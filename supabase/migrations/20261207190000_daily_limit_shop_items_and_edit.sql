-- Daily order limits, 7 Dec 2026 (owner): "While setting order limit, item showing 2 times" and "after set there should be
-- edit option, only remove option is there".
-- 1. Every shop item has a hidden Zoho copy in catalog_products (vendor zoho:...). The picker listed both, so a limit could
--    land on the copy, which customers never buy (Sugar S1 got one of each). admin_set_daily_limit now refuses a Zoho copy.
-- 2. admin_update_daily_limit: change a limit's orders a day, units a day and note in place (same item, same customers).
-- Adds only; the rest of 20261207120000 is unchanged.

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
    -- Zoho's own copy of an item is never sold on the shop: a limit on it would do nothing (7 Dec 2026).
    IF EXISTS (SELECT 1 FROM public.catalog_products p WHERE p.id = item AND coalesce(p.vendor_id, '') LIKE 'zoho:%') THEN
      RAISE EXCEPTION 'This is Zoho''s copy of the item, which customers never buy. Choose the item from the shop.';
    END IF;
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

-- Admin: change a limit in place. Returns the limit's id.
CREATE OR REPLACE FUNCTION public.admin_update_daily_limit(_id bigint, _max_orders integer, _max_qty numeric, _note text DEFAULT '')
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  rule public.daily_order_limits;
  summary text;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can change order limits'; END IF;
  SELECT * INTO rule FROM public.daily_order_limits WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Limit not found'; END IF;
  IF _max_orders IS NULL AND _max_qty IS NULL THEN RAISE EXCEPTION 'Set the orders a day, the units a day, or both'; END IF;
  IF _max_orders IS NOT NULL AND (_max_orders < 1 OR _max_orders > 100) THEN RAISE EXCEPTION 'Orders a day: 1 to 100'; END IF;
  IF _max_qty IS NOT NULL AND (_max_qty <= 0 OR _max_qty > 100000) THEN RAISE EXCEPTION 'Units a day: more than 0, at most 1,00,000'; END IF;
  IF rule.product_id IS NULL AND _max_qty IS NOT NULL THEN RAISE EXCEPTION 'A units-a-day limit is for one item. Set only orders a day for all items.'; END IF;
  IF length(coalesce(_note, '')) > 300 THEN RAISE EXCEPTION 'The note is too long (300 letters at most)'; END IF;
  SELECT left(coalesce(nullif(p.full_name, ''), p.email, ''), 120) INTO who FROM public.profiles p WHERE p.id = uid;
  UPDATE public.daily_order_limits SET max_orders = _max_orders, max_qty = _max_qty, note = btrim(coalesce(_note, '')),
    created_by = uid, created_by_name = coalesce(who, ''), updated_at = now()
  WHERE id = _id;
  summary := concat_ws(' and ',
    CASE WHEN _max_orders IS NOT NULL THEN CASE WHEN _max_orders = 1 THEN '1 order' ELSE _max_orders || ' orders' END END,
    CASE WHEN _max_qty IS NOT NULL THEN private.qty_text(_max_qty) || ' units' END) || ' a day for '
    || CASE WHEN rule.product_id IS NULL THEN 'all items' ELSE rule.product_name END || ', '
    || CASE WHEN rule.all_customers THEN 'all customers' ELSE 'chosen customers' END;
  INSERT INTO public.order_control_log (user_id, customer_name, action, reason, by_id, by_name)
  VALUES (NULL, '', 'daily_limit', left('Changed: ' || summary, 300), uid, coalesce(who, ''));
  RETURN _id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_update_daily_limit(bigint, integer, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_daily_limit(bigint, integer, numeric, text) TO authenticated, service_role;
