-- When each product reached its low-stock level (client, 15 Dec 2026: "when that voice assistant alerting on low-stock
-- this UI need like something attractive and interactive accurately … admin can click stop low-stock alerts only on
-- that respective product").
--
-- The admin panel's low-stock console shows how long every low product has been at or below its alert level, the same
-- for every admin on every device, even when nobody had the panel open when it fell. A stop an admin presses is tied to
-- the low spell it was pressed in, so a product that is restocked and falls again while nobody is looking alerts again.
--
--   * low_since: when free stock last fell to or below the level (minimumStock; no level saved = 30, as the bell's
--     alert counts it; a level of 0 = no alert, so no row).
--   * out_since: when it last reached 0 within this spell (null while some is left).
--   * since_exact: false only for products that were already low when this was added and had no earlier bell alert to
--     date them; the panel then says "at least".
-- Rows are written only by the trigger below (security definer); admins may read them. Nothing else changes.

CREATE TABLE IF NOT EXISTS public.low_stock_watch (
  product_id text PRIMARY KEY REFERENCES public.catalog_products(id) ON DELETE CASCADE,
  low_since timestamptz NOT NULL DEFAULT now(),
  out_since timestamptz,
  since_exact boolean NOT NULL DEFAULT true,
  free numeric NOT NULL DEFAULT 0,
  level numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.low_stock_watch ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read when products went low" ON public.low_stock_watch;
CREATE POLICY "Admins read when products went low" ON public.low_stock_watch
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

REVOKE ALL ON public.low_stock_watch FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.low_stock_watch TO authenticated;

CREATE OR REPLACE FUNCTION public.track_low_stock_since()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  free_now numeric;
  level_now numeric;
BEGIN
  free_now := COALESCE(NULLIF(NEW.payload->>'stock', '')::numeric, 0);
  level_now := COALESCE(NULLIF(NEW.payload->>'minimumStock', '')::numeric, 30);

  IF level_now > 0 AND free_now <= level_now THEN
    INSERT INTO public.low_stock_watch AS w (product_id, low_since, out_since, since_exact, free, level, updated_at)
    VALUES (NEW.id, now(), CASE WHEN free_now <= 0 THEN now() END, true, free_now, level_now, now())
    ON CONFLICT (product_id) DO UPDATE
      SET out_since = CASE WHEN EXCLUDED.free <= 0 THEN COALESCE(w.out_since, now()) ELSE NULL END,
          free = EXCLUDED.free,
          level = EXCLUDED.level,
          updated_at = now()
      WHERE w.free IS DISTINCT FROM EXCLUDED.free OR w.level IS DISTINCT FROM EXCLUDED.level;
  ELSE
    DELETE FROM public.low_stock_watch WHERE product_id = NEW.id;
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN
  -- Keeping this note must never stop a product or its stock from being saved.
  RAISE WARNING 'track_low_stock_since skipped for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.track_low_stock_since() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS catalog_products_track_low_stock ON public.catalog_products;
CREATE TRIGGER catalog_products_track_low_stock
AFTER INSERT OR UPDATE OF payload ON public.catalog_products
FOR EACH ROW EXECUTE FUNCTION public.track_low_stock_since();

-- Products already low now: dated by their latest bell alert ("Low stock alert" when they fell to the level, else
-- "Product out of stock"); with neither, from now and marked "at least".
WITH low_now AS (
  SELECT p.id,
         p.payload->>'name' AS name,
         COALESCE(NULLIF(p.payload->>'stock', '')::numeric, 0) AS free_now,
         COALESCE(NULLIF(p.payload->>'minimumStock', '')::numeric, 30) AS level_now
  FROM public.catalog_products p
),
dated AS (
  SELECT l.*,
         (SELECT max(n.created_at) FROM public.notifications n
           WHERE n.title = 'Low stock alert' AND l.name IS NOT NULL AND left(n.message, length(l.name) + 1) = l.name || ' ') AS low_alert_at,
         (SELECT max(n.created_at) FROM public.notifications n
           WHERE n.title = 'Product out of stock' AND l.name IS NOT NULL AND left(n.message, length(l.name) + 1) = l.name || ' ') AS out_alert_at
  FROM low_now l
  WHERE l.level_now > 0 AND l.free_now <= l.level_now
)
INSERT INTO public.low_stock_watch (product_id, low_since, out_since, since_exact, free, level, updated_at)
SELECT d.id,
       COALESCE(d.low_alert_at, d.out_alert_at, now()),
       CASE WHEN d.free_now <= 0 THEN GREATEST(COALESCE(d.out_alert_at, d.low_alert_at, now()), COALESCE(d.low_alert_at, d.out_alert_at, now())) END,
       (d.low_alert_at IS NOT NULL OR d.out_alert_at IS NOT NULL),
       d.free_now, d.level_now, now()
FROM dated d
ON CONFLICT (product_id) DO NOTHING;
