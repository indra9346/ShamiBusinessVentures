-- 22 Dec 2026 (client): "Today orders came at morning but voice notifications came now" (16:19).
-- Two orders placed at 10:09 were spoken at 16:15, when the hourly Zoho check touched them: the panels announced any
-- changed order made within 12 hours that this computer had not spoken yet. Now the moment an order is really placed
-- (paid and placed, or placed by the office) is kept, and the alerts go by that moment only:
--   * order_placements: one row for each order, the first time it becomes a real order. Only orders from now on have one.
--   * my_godown_order_alerts (partners, staff): orders placed since the time asked, with placed_at. A later change to an
--     order (Zoho check, delivery, a note) never brings it back. Safe for the website version before this one.
--   * admin_order_alerts: the same for the office, all godowns.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.order_placements (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  placed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS order_placements_at_idx ON public.order_placements (placed_at DESC);
ALTER TABLE public.order_placements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_placements FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.order_placements TO service_role;

CREATE OR REPLACE FUNCTION private.note_order_placed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  INSERT INTO public.order_placements (order_id) VALUES (NEW.id) ON CONFLICT (order_id) DO NOTHING;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL; -- an alert must never stop an order
END $function$;
REVOKE ALL ON FUNCTION private.note_order_placed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_note_placed_insert ON public.orders;
CREATE TRIGGER orders_note_placed_insert AFTER INSERT ON public.orders FOR EACH ROW
  WHEN (NEW.order_status NOT IN ('Awaiting Payment', 'Payment Expired', 'Cancelled'))
  EXECUTE FUNCTION private.note_order_placed();
DROP TRIGGER IF EXISTS orders_note_placed_update ON public.orders;
CREATE TRIGGER orders_note_placed_update AFTER UPDATE OF order_status ON public.orders FOR EACH ROW
  WHEN (OLD.order_status IN ('Awaiting Payment', 'Payment Expired', 'Cancelled')
    AND NEW.order_status NOT IN ('Awaiting Payment', 'Payment Expired', 'Cancelled'))
  EXECUTE FUNCTION private.note_order_placed();

/** Orders placed since a time (at most 12 hours back), oldest first, with their lines. _godowns null: every godown. */
CREATE OR REPLACE FUNCTION private.placed_order_alerts(_godowns text[], _since timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', o.id, 'order_no', o.order_no, 'order_status', o.order_status, 'total', o.total, 'branch_id', o.branch_id,
    'created_at', o.created_at, 'placed_at', o.placed_at, 'customer_name', o.customer_name,
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'product_name', i.product_name, 'qty', i.qty))
                       FROM public.order_items i WHERE i.order_id = o.id), '[]'::jsonb)
  ) ORDER BY o.placed_at), '[]'::jsonb)
  FROM (SELECT x.*, p.placed_at FROM public.order_placements p JOIN public.orders x ON x.id = p.order_id
         WHERE p.placed_at >= GREATEST(COALESCE(_since, now() - interval '12 hours'), now() - interval '12 hours')
           AND x.order_status NOT IN ('Awaiting Payment', 'Payment Expired', 'Cancelled')
           AND (_godowns IS NULL OR x.branch_id = ANY (_godowns))
         ORDER BY p.placed_at DESC LIMIT 50) o
$function$;
REVOKE ALL ON FUNCTION private.placed_order_alerts(text[], timestamptz) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_order_alerts(_since timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators can see every order'; END IF;
  RETURN jsonb_build_object('now', now(), 'orders', private.placed_order_alerts(NULL, _since));
END $function$;
REVOKE ALL ON FUNCTION public.admin_order_alerts(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_order_alerts(timestamptz) TO authenticated;

-- The live definition (read 22 Dec 2026, equal to the repo) with only its orders list changed.
CREATE OR REPLACE FUNCTION public.my_godown_order_alerts(_since timestamptz, _with_averages boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  godowns text[];
  result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  SELECT array_agg(DISTINCT branch_id) INTO godowns FROM (
    SELECT branch_id FROM public.channel_partners WHERE user_id = auth.uid() AND status = 'active' AND branch_id IS NOT NULL
    UNION
    SELECT branch_id FROM public.staff_employees WHERE user_id = auth.uid() AND status = 'active' AND branch_id IS NOT NULL
  ) mine;
  IF godowns IS NULL THEN
    RETURN jsonb_build_object('now', now(), 'godowns', '[]'::jsonb, 'orders', '[]'::jsonb, 'averages', '[]'::jsonb, 'voice', NULL);
  END IF;

  SELECT jsonb_build_object(
    'now', now(),
    'godowns', to_jsonb(godowns),
    'orders', private.placed_order_alerts(godowns, _since),
    -- Units of real orders per item over the last 30 days at these godowns (for "unusual order").
    'averages', CASE WHEN _with_averages THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('product_id', s.product_id, 'product_name', s.product_name, 'units', s.units))
      FROM (SELECT COALESCE(i.product_id, i.product_name) AS product_id, max(i.product_name) AS product_name, sum(i.qty) AS units
              FROM public.order_items i JOIN public.orders o ON o.id = i.order_id
             WHERE o.branch_id = ANY (godowns) AND o.created_at >= now() - interval '30 days'
               AND o.order_status NOT IN ('Awaiting Payment', 'Payment Expired', 'Cancelled')
             GROUP BY 1) s
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    -- The office's wording (Admin › Settings › Order alerts); the settings row is admin-only to read.
    'voice', (SELECT value FROM public.settings WHERE key = 'order_voice_alerts')
  ) INTO result;
  RETURN result;
END
$$;
REVOKE ALL ON FUNCTION public.my_godown_order_alerts(timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_godown_order_alerts(timestamptz, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
