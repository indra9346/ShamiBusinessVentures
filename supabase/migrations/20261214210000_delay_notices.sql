-- Delay notices (client, 14 Dec 2026, with the handwritten note on PO-0211260148): on a lorry the customer paid late,
-- head office makes a link to send on WhatsApp "mentioning this delay and our loss". The link never expires, opens
-- anywhere without signing in, carries the invoice date and the product in its address, and every open is counted.
--
-- delay_notices       one per lorry (purchase order): the page as it was made (snapshot: the customer's side only,
--                     never the vendor, the purchase price or our TDS), the address (slug, never changes), on/off,
--                     how often it was sent and opened.
-- delay_notice_opens  one row per open (a phone opening it again within 10 minutes counts once).
--
-- The public page reads only through public.delay_notice(slug) and counts an open through
-- public.delay_notice_opened(slug, device); head office makes, updates and stops links through the admin-only
-- functions below. Only adds. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.delay_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) BETWEEN 12 AND 140),
  po_id text NOT NULL UNIQUE,
  po_number text NOT NULL DEFAULT '',
  invoice_numbers text[] NOT NULL DEFAULT '{}',
  customer_id text NOT NULL DEFAULT '',
  customer_name text NOT NULL DEFAULT '',
  product text NOT NULL DEFAULT '',
  invoice_date date,
  days_late integer,
  delay_cost numeric(14,2),
  snapshot jsonb NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  active boolean NOT NULL DEFAULT true,
  created_by uuid DEFAULT auth.uid(),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  stopped_at timestamptz,
  sent_count integer NOT NULL DEFAULT 0,
  last_sent_at timestamptz,
  open_count integer NOT NULL DEFAULT 0,
  first_opened_at timestamptz,
  last_opened_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.delay_notice_opens (
  id bigserial PRIMARY KEY,
  notice_id uuid NOT NULL REFERENCES public.delay_notices(id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now(),
  device text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS delay_notice_opens_notice_idx ON public.delay_notice_opens (notice_id, opened_at DESC);

ALTER TABLE public.delay_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delay_notice_opens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS delay_notices_admin_read ON public.delay_notices;
CREATE POLICY delay_notices_admin_read ON public.delay_notices FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS delay_notice_opens_admin_read ON public.delay_notice_opens;
CREATE POLICY delay_notice_opens_admin_read ON public.delay_notice_opens FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.delay_notices, public.delay_notice_opens FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.delay_notices, public.delay_notice_opens FROM authenticated;
GRANT SELECT ON public.delay_notices, public.delay_notice_opens TO authenticated;

-- The admin's name for "made by" / "updated by".
CREATE OR REPLACE FUNCTION private.delay_notice_admin_name(_me uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.email), ''), 'Admin') FROM public.profiles p WHERE p.id = _me
$function$;
REVOKE ALL ON FUNCTION private.delay_notice_admin_name(uuid) FROM PUBLIC, anon, authenticated;

-- Make the link for a lorry, or update its page (the address stays the same, so a link already sent keeps working).
CREATE OR REPLACE FUNCTION public.delay_notice_save(
  _po_id text, _po_number text, _slug text, _invoice_numbers text[], _customer_id text, _customer_name text,
  _product text, _invoice_date date, _days_late integer, _delay_cost numeric, _snapshot jsonb, _note text)
RETURNS public.delay_notices LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  who text;
  saved public.delay_notices;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can make delay links'; END IF;
  IF coalesce(btrim(_po_id), '') = '' THEN RAISE EXCEPTION 'Which lorry?'; END IF;
  IF _snapshot IS NULL OR jsonb_typeof(_snapshot) <> 'object' OR octet_length(_snapshot::text) > 60000 THEN RAISE EXCEPTION 'The page is missing or too long'; END IF;
  who := coalesce(private.delay_notice_admin_name(me), 'Admin');
  INSERT INTO public.delay_notices AS n (slug, po_id, po_number, invoice_numbers, customer_id, customer_name, product, invoice_date, days_late,
    delay_cost, snapshot, note, created_by, created_by_name, updated_by_name)
  VALUES (_slug, _po_id, coalesce(_po_number, ''), coalesce(_invoice_numbers, '{}'), coalesce(_customer_id, ''), coalesce(_customer_name, ''),
    coalesce(_product, ''), _invoice_date, _days_late, _delay_cost, _snapshot, left(coalesce(_note, ''), 1000), me, who, who)
  ON CONFLICT (po_id) DO UPDATE SET
    po_number = excluded.po_number, invoice_numbers = excluded.invoice_numbers, customer_id = excluded.customer_id,
    customer_name = excluded.customer_name, product = excluded.product, invoice_date = excluded.invoice_date,
    days_late = excluded.days_late, delay_cost = excluded.delay_cost, snapshot = excluded.snapshot, note = excluded.note,
    updated_by_name = excluded.updated_by_name, updated_at = now()
  RETURNING * INTO saved;
  RETURN saved;
END
$function$;

-- Stop a link (the page then says it was withdrawn) or start it again.
CREATE OR REPLACE FUNCTION public.delay_notice_set_active(_id uuid, _active boolean)
RETURNS public.delay_notices LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  saved public.delay_notices;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can stop or start delay links'; END IF;
  UPDATE public.delay_notices SET active = _active, stopped_at = CASE WHEN _active THEN NULL ELSE now() END,
    updated_by_name = coalesce(private.delay_notice_admin_name(me), 'Admin'), updated_at = now()
  WHERE id = _id RETURNING * INTO saved;
  IF saved.id IS NULL THEN RAISE EXCEPTION 'No such delay link'; END IF;
  RETURN saved;
END
$function$;

-- Head office opened WhatsApp with the message (the person still taps send there).
CREATE OR REPLACE FUNCTION public.delay_notice_mark_sent(_id uuid)
RETURNS public.delay_notices LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  saved public.delay_notices;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can send delay links'; END IF;
  UPDATE public.delay_notices SET sent_count = sent_count + 1, last_sent_at = now() WHERE id = _id RETURNING * INTO saved;
  IF saved.id IS NULL THEN RAISE EXCEPTION 'No such delay link'; END IF;
  RETURN saved;
END
$function$;

-- The public page: anyone with the address, no sign-in. Only the page as made (the customer's side) and whether it
-- is still on; a stopped link returns {active:false} and nothing else.
CREATE OR REPLACE FUNCTION public.delay_notice(_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT CASE WHEN n.active
    THEN jsonb_build_object('active', true, 'slug', n.slug, 'snapshot', n.snapshot, 'note', n.note, 'updated_at', n.updated_at)
    ELSE jsonb_build_object('active', false, 'slug', n.slug) END
  FROM public.delay_notices n WHERE n.slug = lower(btrim(_slug))
$function$;

-- Count an open (called by the page itself once it shows, so a WhatsApp link preview does not count). Head office
-- opening its own link does not count; the same phone again within 10 minutes counts once.
CREATE OR REPLACE FUNCTION public.delay_notice_opened(_slug text, _device text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  nid uuid;
  dev text := left(coalesce(_device, ''), 200);
BEGIN
  IF me IS NOT NULL AND public.has_role(me, 'admin') THEN RETURN; END IF;
  SELECT id INTO nid FROM public.delay_notices WHERE slug = lower(btrim(_slug)) AND active;
  IF nid IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.delay_notice_opens WHERE notice_id = nid AND device = dev AND opened_at > now() - interval '10 minutes') THEN RETURN; END IF;
  IF (SELECT count(*) FROM public.delay_notice_opens WHERE notice_id = nid AND opened_at > now() - interval '1 day') >= 500 THEN RETURN; END IF;
  INSERT INTO public.delay_notice_opens (notice_id, device) VALUES (nid, dev);
  UPDATE public.delay_notices SET open_count = open_count + 1, first_opened_at = coalesce(first_opened_at, now()), last_opened_at = now() WHERE id = nid;
END
$function$;

REVOKE ALL ON FUNCTION public.delay_notice_save(text, text, text, text[], text, text, text, date, integer, numeric, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delay_notice_set_active(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delay_notice_mark_sent(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delay_notice_save(text, text, text, text[], text, text, text, date, integer, numeric, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delay_notice_set_active(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delay_notice_mark_sent(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.delay_notice(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delay_notice_opened(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delay_notice(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delay_notice_opened(text, text) TO anon, authenticated;

COMMIT;
