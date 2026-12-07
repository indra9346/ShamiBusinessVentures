-- 7 Dec 2026, two owner requests. Adds only (no data changed):
--
-- 1. The 1-hour rule for UTRs: "after 1 hour they should not be able to update UTR number, just show order cancelled;
--    even channel partner should not have option to enter UTR after 1 hour; only admin will have in backend".
--    A customer or channel partner can send a UTR until 1 hour after the order was placed, or until the end of its
--    payment time if that is later (a NEFT/RTGS checkout given more time). After it, only an admin (or the server).
--
-- 2. Daily limits: "Give option to admin to set maximum orders per day, per item wise, option for selected customers
--    and all customers". A limit is for one item (orders a day with it, units a day, or both) or for all items together
--    (orders a day). It is for every customer, or for chosen customers; a customer's own limit wins over the one for
--    everybody. Days are India days. Checkouts not paid in time and cancelled orders do not count. Admins placing an
--    order and the server are never stopped.

CREATE SCHEMA IF NOT EXISTS private;

----------------------------------------------------------------------------------------------------------------------
-- 1. No UTR from customers or channel partners 1 hour after the order
----------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.utr_window_closed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  placed timestamptz;
  hold_end timestamptz;
  order_no text;
  office text;
BEGIN
  -- Our office (admins) and the server (bank alerts, Zoho) are not limited.
  IF uid IS NULL OR public.has_role(uid, 'admin') THEN RETURN NEW; END IF;
  -- Only a UTR being sent: not an approval, a rejection or a note on one sent in time.
  IF NEW.status IS DISTINCT FROM 'submitted' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'submitted' AND private.same_utr(OLD.utr, NEW.utr) THEN RETURN NEW; END IF;
  SELECT o.created_at, o.payment_hold_until, o.order_no INTO placed, hold_end, order_no FROM public.orders o WHERE o.id = NEW.order_id;
  IF placed IS NULL THEN RETURN NEW; END IF;
  IF now() < greatest(placed + interval '1 hour', coalesce(hold_end, placed)) THEN RETURN NEW; END IF;
  SELECT nullif(btrim(s.value->>'phone'), '') INTO office FROM public.settings s WHERE s.key = 'company';
  RAISE EXCEPTION USING ERRCODE = 'P0001', HINT = 'utr_window_closed',
    MESSAGE = format('More than 1 hour has passed since %s was placed, so it is cancelled. If the money already left the account, call Grain Bazar%s with the UTR: only our office can add the payment now.',
      order_no, CASE WHEN office IS NOT NULL THEN ' on ' || office ELSE '' END);
END;
$function$;
REVOKE ALL ON FUNCTION private.utr_window_closed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS upi_payment_submissions_utr_window ON public.upi_payment_submissions;
CREATE TRIGGER upi_payment_submissions_utr_window
  BEFORE INSERT OR UPDATE OF utr, status ON public.upi_payment_submissions
  FOR EACH ROW EXECUTE FUNCTION private.utr_window_closed();

----------------------------------------------------------------------------------------------------------------------
-- 2. Daily order limits per item, for all customers or chosen ones
----------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.daily_order_limits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Null: all items together (only "orders a day").
  product_id text,
  product_name text NOT NULL DEFAULT '' CHECK (length(product_name) <= 200),
  max_orders integer CHECK (max_orders BETWEEN 1 AND 100),
  max_qty numeric(14,2) CHECK (max_qty > 0 AND max_qty <= 100000),
  all_customers boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by uuid,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_order_limits_has_a_limit CHECK (max_orders IS NOT NULL OR max_qty IS NOT NULL),
  CONSTRAINT daily_order_limits_units_need_an_item CHECK (product_id IS NOT NULL OR max_qty IS NULL)
);
-- One limit for everybody per item (and one for all items together).
CREATE UNIQUE INDEX IF NOT EXISTS daily_order_limits_one_for_all ON public.daily_order_limits ((coalesce(product_id, '*'))) WHERE all_customers;
ALTER TABLE public.daily_order_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_order_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.daily_order_limits_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.daily_order_limits TO authenticated;
GRANT ALL ON public.daily_order_limits TO service_role;
GRANT ALL ON SEQUENCE public.daily_order_limits_id_seq TO service_role;
DROP POLICY IF EXISTS daily_order_limits_admin_read ON public.daily_order_limits;
CREATE POLICY daily_order_limits_admin_read ON public.daily_order_limits FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- The customers of a limit for chosen customers. scope copies the item ('*' for all items): a customer has at most one
-- such limit per item.
CREATE TABLE IF NOT EXISTS public.daily_order_limit_customers (
  limit_id bigint NOT NULL REFERENCES public.daily_order_limits(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  PRIMARY KEY (limit_id, user_id),
  UNIQUE (user_id, scope)
);
ALTER TABLE public.daily_order_limit_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_order_limit_customers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.daily_order_limit_customers TO authenticated;
GRANT ALL ON public.daily_order_limit_customers TO service_role;
DROP POLICY IF EXISTS daily_order_limit_customers_admin_read ON public.daily_order_limit_customers;
CREATE POLICY daily_order_limit_customers_admin_read ON public.daily_order_limit_customers FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- The log of order controls takes these changes too.
ALTER TABLE public.order_control_log DROP CONSTRAINT IF EXISTS order_control_log_action_check;
ALTER TABLE public.order_control_log ADD CONSTRAINT order_control_log_action_check
  CHECK (action IN ('restricted', 'allowed', 'paused', 'resumed', 'limit', 'daily_limit'));

-- Midnight today in India.
CREATE OR REPLACE FUNCTION private.india_day_start()
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $function$
  SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
$function$;
REVOKE ALL ON FUNCTION private.india_day_start() FROM PUBLIC, anon, authenticated;

-- "once", "twice", "3 times".
CREATE OR REPLACE FUNCTION private.times_text(_n integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE WHEN _n = 1 THEN 'once' WHEN _n = 2 THEN 'twice' ELSE _n::text || ' times' END
$function$;
REVOKE ALL ON FUNCTION private.times_text(integer) FROM PUBLIC, anon, authenticated;

-- The limit that applies to this customer for this item (null: all items together): their own first, else everybody's.
CREATE OR REPLACE FUNCTION private.daily_limit_for(_user_id uuid, _product_id text)
RETURNS public.daily_order_limits
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT l.* FROM public.daily_order_limits l
   WHERE coalesce(l.product_id, '*') = coalesce(_product_id, '*')
     AND (l.all_customers OR EXISTS (SELECT 1 FROM public.daily_order_limit_customers c WHERE c.limit_id = l.id AND c.user_id = _user_id))
   ORDER BY l.all_customers ASC, l.id DESC
   LIMIT 1
$function$;
REVOKE ALL ON FUNCTION private.daily_limit_for(uuid, text) FROM PUBLIC, anon, authenticated;

-- Orders that count for a day: not cancelled, not a checkout that ran out of time.
CREATE OR REPLACE FUNCTION private.counts_for_day(_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT coalesce(_status, '') NOT IN ('Cancelled', 'Payment Expired', 'Rejected')
$function$;
REVOKE ALL ON FUNCTION private.counts_for_day(text) FROM PUBLIC, anon, authenticated;

-- Checkouts a customer made today. With partner points on (platform_features.marketplace_vendors) one checkout makes
-- one order per point, seconds apart: orders under 20 seconds apart are one checkout (as the quick-repeat cap counts).
CREATE OR REPLACE FUNCTION private.checkouts_today(_user_id uuid)
RETURNS TABLE (checkouts integer, last_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  split_on boolean;
  times timestamptz[];
  n integer := 0;
BEGIN
  SELECT coalesce(s.value->>'marketplace_vendors', 'false') = 'true' INTO split_on FROM public.settings s WHERE s.key = 'platform_features';
  SELECT array_agg(o.created_at ORDER BY o.created_at) INTO times FROM public.orders o
   WHERE o.user_id = _user_id AND o.parent_order_no IS NULL AND o.created_at >= private.india_day_start() AND private.counts_for_day(o.order_status);
  IF times IS NULL THEN checkouts := 0; last_at := NULL; RETURN NEXT; RETURN; END IF;
  FOR i IN 1..array_length(times, 1) LOOP
    IF NOT (coalesce(split_on, false) AND i > 1 AND times[i] - times[i - 1] <= interval '20 seconds') THEN n := n + 1; END IF;
  END LOOP;
  checkouts := n; last_at := times[array_length(times, 1)];
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION private.checkouts_today(uuid) FROM PUBLIC, anon, authenticated;

-- All items together: at most N orders (checkouts) a day.
CREATE OR REPLACE FUNCTION private.enforce_daily_order_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  rule public.daily_order_limits;
  done integer;
  last_at timestamptz;
  split_on boolean;
BEGIN
  IF uid IS NULL OR public.has_role(uid, 'admin') THEN RETURN NEW; END IF;
  IF NEW.user_id IS NULL OR NEW.parent_order_no IS NOT NULL THEN RETURN NEW; END IF;
  rule := private.daily_limit_for(NEW.user_id, NULL);
  IF rule.id IS NULL OR rule.max_orders IS NULL THEN RETURN NEW; END IF;
  SELECT c.checkouts, c.last_at INTO done, last_at FROM private.checkouts_today(NEW.user_id) c;
  IF done < rule.max_orders THEN RETURN NEW; END IF;
  -- The next order of a checkout under way (partner points) is the same checkout.
  SELECT coalesce(s.value->>'marketplace_vendors', 'false') = 'true' INTO split_on FROM public.settings s WHERE s.key = 'platform_features';
  IF coalesce(split_on, false) AND last_at > now() - interval '20 seconds' THEN RETURN NEW; END IF;
  RAISE EXCEPTION USING ERRCODE = 'P0001', HINT = 'daily_limit',
    MESSAGE = format('You can place %s a day, and you have placed %s today. Please order again tomorrow.',
      CASE WHEN rule.max_orders = 1 THEN '1 order' ELSE rule.max_orders || ' orders' END,
      CASE WHEN done = 1 THEN '1' ELSE done::text END);
END;
$function$;
REVOKE ALL ON FUNCTION private.enforce_daily_order_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS orders_daily_limit ON public.orders;
CREATE TRIGGER orders_daily_limit BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.enforce_daily_order_limit();

-- One item: at most N orders a day with it, and/or at most N units a day.
CREATE OR REPLACE FUNCTION private.enforce_daily_item_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  o record;
  rule public.daily_order_limits;
  orders_today integer;
  qty_today numeric;
  in_this_order numeric;
  label text;
  room numeric;
BEGIN
  IF uid IS NULL OR public.has_role(uid, 'admin') THEN RETURN NEW; END IF;
  SELECT x.id, x.user_id, x.parent_order_no INTO o FROM public.orders x WHERE x.id = NEW.order_id;
  -- An order split off later only moves lines that were checked when they were bought.
  IF o.user_id IS NULL OR o.parent_order_no IS NOT NULL THEN RETURN NEW; END IF;
  rule := private.daily_limit_for(o.user_id, NEW.product_id);
  IF rule.id IS NULL THEN RETURN NEW; END IF;
  SELECT count(DISTINCT coalesce(x.parent_order_no, x.order_no)), coalesce(sum(i.qty), 0) INTO orders_today, qty_today
    FROM public.order_items i JOIN public.orders x ON x.id = i.order_id
   WHERE x.user_id = o.user_id AND i.product_id = NEW.product_id AND x.id <> o.id
     AND x.created_at >= private.india_day_start() AND private.counts_for_day(x.order_status);
  SELECT coalesce(sum(i.qty), 0) INTO in_this_order FROM public.order_items i WHERE i.order_id = o.id AND i.product_id = NEW.product_id;
  label := coalesce(nullif(btrim(NEW.product_name), ''), nullif(rule.product_name, ''), 'this item');
  IF rule.max_orders IS NOT NULL AND in_this_order = 0 AND orders_today >= rule.max_orders THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', HINT = 'daily_limit',
      MESSAGE = format('You can order %s at most %s a day, and you have ordered it %s today. Please order it again tomorrow, or take it out of your cart.',
        label, private.times_text(rule.max_orders), private.times_text(orders_today));
  END IF;
  IF rule.max_qty IS NOT NULL AND qty_today + in_this_order + NEW.qty > rule.max_qty THEN
    room := greatest(rule.max_qty - qty_today - in_this_order, 0);
    RAISE EXCEPTION USING ERRCODE = 'P0001', HINT = 'daily_limit',
      MESSAGE = CASE WHEN room > 0
        THEN format('You can buy at most %s of %s a day. You can add %s more today: lower the quantity in your cart.',
          private.qty_text(rule.max_qty), label, private.qty_text(room))
        ELSE format('You can buy at most %s of %s a day, and you have ordered that many today. Please order it again tomorrow, or take it out of your cart.',
          private.qty_text(rule.max_qty), label) END;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.enforce_daily_item_limit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS order_items_daily_limit ON public.order_items;
CREATE TRIGGER order_items_daily_limit BEFORE INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION private.enforce_daily_item_limit();

-- The limits that apply to the signed-in shopper, with what they used today (signed out: the limits for everybody).
-- [{productId (null: all items), productName, maxOrders, maxQty, ordersToday, qtyToday}]
CREATE OR REPLACE FUNCTION public.my_daily_limits()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  result jsonb := '[]'::jsonb;
  scope_row record;
  rule public.daily_order_limits;
  orders_today integer;
  qty_today numeric;
BEGIN
  IF uid IS NOT NULL AND public.has_role(uid, 'admin') THEN RETURN result; END IF;
  FOR scope_row IN
    SELECT DISTINCT l.product_id FROM public.daily_order_limits l
     WHERE l.all_customers OR (uid IS NOT NULL AND EXISTS (SELECT 1 FROM public.daily_order_limit_customers c WHERE c.limit_id = l.id AND c.user_id = uid))
  LOOP
    rule := private.daily_limit_for(uid, scope_row.product_id);
    IF rule.id IS NULL THEN CONTINUE; END IF;
    orders_today := 0; qty_today := 0;
    IF uid IS NOT NULL AND rule.product_id IS NULL THEN
      SELECT c.checkouts INTO orders_today FROM private.checkouts_today(uid) c;
    ELSIF uid IS NOT NULL THEN
      SELECT count(DISTINCT coalesce(x.parent_order_no, x.order_no)), coalesce(sum(i.qty), 0) INTO orders_today, qty_today
        FROM public.order_items i JOIN public.orders x ON x.id = i.order_id
       WHERE x.user_id = uid AND i.product_id = rule.product_id
         AND x.created_at >= private.india_day_start() AND private.counts_for_day(x.order_status);
    END IF;
    result := result || jsonb_build_array(jsonb_build_object(
      'productId', rule.product_id, 'productName', rule.product_name, 'maxOrders', rule.max_orders, 'maxQty', rule.max_qty,
      'ordersToday', coalesce(orders_today, 0), 'qtyToday', coalesce(qty_today, 0)));
  END LOOP;
  RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION public.my_daily_limits() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_daily_limits() TO anon, authenticated, service_role;

-- Admin: set a limit for one item (or all items: _product_id null), for everybody (_user_ids empty) or chosen customers.
-- Chosen customers who had their own limit for this item get the new one instead. Returns the limit's id.
CREATE OR REPLACE FUNCTION public.admin_set_daily_limit(_product_id text, _max_orders integer, _max_qty numeric, _user_ids uuid[] DEFAULT NULL, _note text DEFAULT '')
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  item text := nullif(btrim(coalesce(_product_id, '')), '');
  item_scope text;
  item_name text := '';
  people uuid[];
  new_id bigint;
  summary text;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can set order limits'; END IF;
  IF _max_orders IS NULL AND _max_qty IS NULL THEN RAISE EXCEPTION 'Set the orders a day, the units a day, or both'; END IF;
  IF _max_orders IS NOT NULL AND (_max_orders < 1 OR _max_orders > 100) THEN RAISE EXCEPTION 'Orders a day: 1 to 100'; END IF;
  IF _max_qty IS NOT NULL AND (_max_qty <= 0 OR _max_qty > 100000) THEN RAISE EXCEPTION 'Units a day: more than 0, at most 1,00,000'; END IF;
  IF item IS NULL AND _max_qty IS NOT NULL THEN RAISE EXCEPTION 'A units-a-day limit is for one item. Choose the item, or set only orders a day for all items.'; END IF;
  IF length(coalesce(_note, '')) > 300 THEN RAISE EXCEPTION 'The note is too long (300 letters at most)'; END IF;
  IF item IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.catalog_products p WHERE p.id = item) THEN RAISE EXCEPTION 'Item not found'; END IF;
    item_name := left(coalesce(private.product_name(item), item), 200);
  END IF;
  item_scope := coalesce(item, '*');
  SELECT array_agg(DISTINCT u) INTO people FROM unnest(coalesce(_user_ids, ARRAY[]::uuid[])) u WHERE u IS NOT NULL;
  IF coalesce(array_length(people, 1), 0) > 2000 THEN RAISE EXCEPTION 'Choose at most 2,000 customers at a time'; END IF;
  SELECT left(coalesce(nullif(p.full_name, ''), p.email, ''), 120) INTO who FROM public.profiles p WHERE p.id = uid;

  IF coalesce(array_length(people, 1), 0) = 0 THEN
    INSERT INTO public.daily_order_limits (product_id, product_name, max_orders, max_qty, all_customers, note, created_by, created_by_name)
    VALUES (item, item_name, _max_orders, _max_qty, true, btrim(coalesce(_note, '')), uid, coalesce(who, ''))
    ON CONFLICT ((coalesce(product_id, '*'))) WHERE all_customers
    DO UPDATE SET max_orders = EXCLUDED.max_orders, max_qty = EXCLUDED.max_qty, note = EXCLUDED.note, product_name = EXCLUDED.product_name,
      created_by = EXCLUDED.created_by, created_by_name = EXCLUDED.created_by_name, updated_at = now()
    RETURNING id INTO new_id;
  ELSE
    IF EXISTS (SELECT 1 FROM unnest(people) u WHERE NOT EXISTS (SELECT 1 FROM auth.users a WHERE a.id = u)) THEN RAISE EXCEPTION 'Customer not found'; END IF;
    INSERT INTO public.daily_order_limits (product_id, product_name, max_orders, max_qty, all_customers, note, created_by, created_by_name)
    VALUES (item, item_name, _max_orders, _max_qty, false, btrim(coalesce(_note, '')), uid, coalesce(who, ''))
    RETURNING id INTO new_id;
    -- Their earlier own limit for this item gives way to this one.
    DELETE FROM public.daily_order_limit_customers c WHERE c.scope = item_scope AND c.user_id = ANY (people);
    INSERT INTO public.daily_order_limit_customers (limit_id, user_id, scope) SELECT new_id, u, item_scope FROM unnest(people) u;
    DELETE FROM public.daily_order_limits l WHERE NOT l.all_customers AND l.id <> new_id
      AND NOT EXISTS (SELECT 1 FROM public.daily_order_limit_customers c WHERE c.limit_id = l.id);
  END IF;

  summary := concat_ws(' and ',
    CASE WHEN _max_orders IS NOT NULL THEN CASE WHEN _max_orders = 1 THEN '1 order' ELSE _max_orders || ' orders' END END,
    CASE WHEN _max_qty IS NOT NULL THEN private.qty_text(_max_qty) || ' units' END) || ' a day for '
    || CASE WHEN item IS NULL THEN 'all items' ELSE item_name END || ', '
    || CASE WHEN coalesce(array_length(people, 1), 0) = 0 THEN 'all customers' ELSE array_length(people, 1) || ' chosen customer(s)' END;
  INSERT INTO public.order_control_log (user_id, customer_name, action, reason, by_id, by_name)
  VALUES (NULL, '', 'daily_limit', left('Set: ' || summary, 300), uid, coalesce(who, ''));
  RETURN new_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_daily_limit(text, integer, numeric, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_daily_limit(text, integer, numeric, uuid[], text) TO authenticated, service_role;

-- Admin: remove a limit, or only some of its chosen customers. Returns how many limits were removed.
CREATE OR REPLACE FUNCTION public.admin_remove_daily_limit(_id bigint, _user_ids uuid[] DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  rule public.daily_order_limits;
  removed integer := 0;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can remove order limits'; END IF;
  SELECT * INTO rule FROM public.daily_order_limits WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Limit not found'; END IF;
  SELECT left(coalesce(nullif(p.full_name, ''), p.email, ''), 120) INTO who FROM public.profiles p WHERE p.id = uid;
  IF coalesce(array_length(_user_ids, 1), 0) > 0 AND NOT rule.all_customers THEN
    DELETE FROM public.daily_order_limit_customers c WHERE c.limit_id = _id AND c.user_id = ANY (_user_ids);
    IF NOT EXISTS (SELECT 1 FROM public.daily_order_limit_customers c WHERE c.limit_id = _id) THEN
      DELETE FROM public.daily_order_limits WHERE id = _id; removed := 1;
    END IF;
  ELSE
    DELETE FROM public.daily_order_limits WHERE id = _id; removed := 1;
  END IF;
  INSERT INTO public.order_control_log (user_id, customer_name, action, reason, by_id, by_name)
  VALUES (NULL, '', 'daily_limit', left('Removed: ' || CASE WHEN rule.product_id IS NULL THEN 'all items' ELSE rule.product_name END
    || CASE WHEN rule.all_customers THEN ', all customers' WHEN coalesce(array_length(_user_ids, 1), 0) > 0 THEN ', ' || array_length(_user_ids, 1) || ' chosen customer(s)' ELSE ', chosen customers' END, 300),
    uid, coalesce(who, ''));
  RETURN removed;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_remove_daily_limit(bigint, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_remove_daily_limit(bigint, uuid[]) TO authenticated, service_role;
