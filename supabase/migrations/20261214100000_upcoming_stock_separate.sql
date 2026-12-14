-- Ready stock and upcoming stock, separately (client, 14 Dec 2026: "Do separately upcoming stock").
--
-- Until now one cart line took the godown's ready units first and then arriving (pre-order) units, so an order of
-- more than the ready stock waited for the lorry as a whole. Now the shop sends, per line, which stock it is:
--   'ready'    ready units only (collect now); more than the ready stock is refused with a clear message;
--   'upcoming' arriving units only (pre-order, collected after the goods arrive); the ready stock stays for others.
-- Lines without it (older app versions still open in a browser) work as before.
--
-- private.take_order_line gets _upcoming_only (default false: every other caller is unchanged; the old 7-argument
-- function is dropped so calls resolve to this one). place_marketplace_order is the live definition (checked equal to
-- the repo on 14 Dec 2026) with the per-line choice. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP FUNCTION IF EXISTS private.take_order_line(uuid, text, text, numeric, boolean, numeric, text);
CREATE OR REPLACE FUNCTION private.take_order_line(_item uuid, _product text, _branch text, _qty numeric, _routing_on boolean, _preorder_allowed numeric, _context text, _upcoming_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  prod public.catalog_products%ROWTYPE;
  bs public.branch_stock%ROWTYPE;
  lot public.batches%ROWTYPE;
  ready_now numeric;
  ready_part numeric;
  pre_part numeric;
  need numeric;
  take numeric;
  sellable_sum numeric;
  first_by date;
  last_by date;
BEGIN
  SELECT * INTO prod FROM public.catalog_products WHERE id = _product;
  IF _routing_on THEN
    SELECT * INTO bs FROM public.branch_stock WHERE branch_id = _branch AND product_id = _product FOR UPDATE;
    ready_now := COALESCE(bs.stock, 0);
  ELSE
    ready_now := COALESCE((prod.payload->>'stock')::numeric, 0);
  END IF;
  -- 14 Dec 2026: an upcoming-stock line takes arriving units only, and leaves the ready stock for others.
  ready_part := CASE WHEN _upcoming_only THEN 0 ELSE LEAST(_qty, GREATEST(0, floor(ready_now))) END;
  pre_part := _qty - ready_part;
  IF pre_part > 0 THEN
    -- 14 Dec 2026: a ready-stock line never becomes a pre-order.
    IF _context = 'checkout_ready' THEN
      RAISE EXCEPTION 'Only % of % ready now. Order the rest as upcoming stock.', private.qty_text(ready_part), private.product_name(_product);
    END IF;
    IF NOT private.preorder_on() OR NOT _routing_on THEN RAISE EXCEPTION 'A product does not have enough available stock'; END IF;
    PERFORM 1 FROM public.batches WHERE product_id = _product AND branch_id = _branch AND stage = 'incoming' ORDER BY id FOR UPDATE;
    SELECT COALESCE(sum(private.lot_sellable(b)), 0), min(b.expected_date) FILTER (WHERE private.lot_sellable(b) > 0)
      INTO sellable_sum, first_by
      FROM public.batches b WHERE b.product_id = _product AND b.branch_id = _branch AND b.stage = 'incoming';
    IF pre_part > COALESCE(_preorder_allowed, 0) THEN
      IF _context = 'admin_edit' THEN
        RAISE EXCEPTION 'Only % ready now at %; pre-order units can only be ordered by the customer.', private.qty_text(ready_part), private.godown_name(_branch);
      ELSIF _context = 'replace' THEN
        RAISE EXCEPTION 'Only % ready now; the rest would be a pre-order the customer did not agree to. Refund, or wait for stock.', private.qty_text(ready_part);
      ELSIF sellable_sum > 0 THEN
        RAISE EXCEPTION '% is partly arriving later (by %). Tick the pre-order box to continue.', private.product_name(_product), to_char(first_by, 'DD Mon YYYY');
      ELSE
        RAISE EXCEPTION 'A product does not have enough available stock';
      END IF;
    END IF;
    IF pre_part > LEAST(sellable_sum, GREATEST(0, COALESCE(bs.free_total, 0) - ready_part)) THEN
      RAISE EXCEPTION 'Arriving stock of % changed while you were ordering. Refresh and try again.', private.product_name(_product);
    END IF;
  END IF;

  UPDATE public.catalog_products
    SET payload = jsonb_set(
      jsonb_set(payload, '{stock}', to_jsonb(COALESCE((payload->>'stock')::numeric, 0) - _qty), true),
      '{sold}', to_jsonb(COALESCE((payload->>'sold')::numeric, 0) + _qty), true
    ), updated_at = now()
    WHERE id = _product;

  -- Batches: the oldest purchase at this order's godown first (FIFO), split when needed; stock without a batch stays
  -- unbatched. Received batches only.
  IF ready_part > 0 THEN
    PERFORM private.allocate_order_item_batches(_item, _product, _branch, ready_part);
  END IF;
  need := pre_part;
  IF need > 0 THEN
    FOR lot IN SELECT * FROM public.batches
                WHERE product_id = _product AND branch_id = _branch AND stage = 'incoming'
                ORDER BY expected_date, created_at, batch_code LOOP
      EXIT WHEN need <= 0;
      take := LEAST(need, private.lot_sellable(lot));
      CONTINUE WHEN take <= 0;
      UPDATE public.batches SET remaining_quantity = remaining_quantity - take WHERE id = lot.id;
      INSERT INTO public.order_item_batch_allocations (order_item_id, batch_id, reserved_quantity, unit_cost)
        VALUES (_item, lot.id, take, lot.unit_cost);
      need := need - take;
      last_by := GREATEST(last_by, lot.expected_date);
    END LOOP;
    IF need > 0 THEN
      RAISE EXCEPTION 'Arriving stock of % changed while you were ordering. Refresh and try again.', private.product_name(_product);
    END IF;
    UPDATE public.order_items SET preorder_qty = pre_part, preorder_by = last_by WHERE id = _item;
  END IF;
  RETURN jsonb_build_object('ready', ready_part, 'preorder', pre_part, 'by', last_by);
END $function$;
REVOKE ALL ON FUNCTION private.take_order_line(uuid, text, text, numeric, boolean, numeric, text, boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.place_marketplace_order(_order_no text, _target_user_id uuid, _customer_name text, _customer_email text, _customer_phone text, _customer_gstin text, _shipping_address jsonb, _shipping_method text, _payment_method text, _items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  line jsonb;
  kind text;
  item_product public.catalog_products%ROWTYPE;
  qty integer;
  subtotal numeric(14,2) := 0;
  gst_amount numeric(14,2) := 0;
  goods_total numeric(14,2) := 0;
  line_gross numeric(14,2);
  line_gst numeric(14,2);
  shipping_amount numeric(14,2) := 0;
  order_total numeric(14,2);
  product_price numeric(14,2);
  product_gst numeric(5,2);
  stock_now numeric(14,2);
  target_branch text;
  final_order_no text;
  branch_row public.branches%ROWTYPE;
  fulfilment text;
  routing_on boolean;
  vendor_points text[];
  items_json jsonb := '[]'::jsonb;
  created_order_id uuid;
  order_item_id uuid;
  batch_row record;
  qty_to_allocate numeric(14,2);
  batch_take numeric(14,2);
  available_batch_qty numeric(14,2);
  free_above numeric(14,2) := 10000;
  standard_shipping numeric(14,2) := 250;
  express_shipping numeric(14,2) := 650;
  profile_name text;
  profile_email text;
  profile_phone text;
  profile_gstin text;
  -- Added 14 Nov 2026: pre-orders.
  preorder_ok boolean := private.preorder_on();
  require_ack boolean := private.preorder_require_ack();
  ready_now numeric(14,2);
  requested_qty numeric(14,2);
  any_pre boolean := false;
  accept boolean;
  took jsonb;
  out_items jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR _target_user_id IS NULL THEN
    RAISE EXCEPTION 'Sign in is required to place an order';
  END IF;
  IF public.has_role(auth.uid(), 'admin') THEN
    IF NOT public.has_role(_target_user_id, 'customer') THEN
      RAISE EXCEPTION 'The selected account is not a customer';
    END IF;
  ELSIF NOT public.has_role(auth.uid(), 'customer') OR _target_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Customers can place orders only for their own account';
  END IF;
  IF jsonb_typeof(_items) <> 'array' OR jsonb_array_length(_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one product to the order';
  END IF;
  IF _shipping_method NOT IN ('Pickup', 'Standard', 'Express') THEN
    RAISE EXCEPTION 'Invalid shipping method';
  END IF;
  IF _payment_method = 'Cash on Delivery' THEN
    RAISE EXCEPTION 'Cash on delivery is not enabled for this store';
  END IF;
  IF _shipping_address IS NULL OR jsonb_typeof(_shipping_address) <> 'object' THEN
    RAISE EXCEPTION 'A delivery address is required';
  END IF;
  IF COALESCE(_shipping_address->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR NOT EXISTS (
      SELECT 1 FROM public.addresses
      WHERE id = (_shipping_address->>'id')::uuid AND user_id = _target_user_id
    ) THEN
    RAISE EXCEPTION 'Choose a saved address belonging to this customer account';
  END IF;
  SELECT full_name, email, phone, gstin
    INTO profile_name, profile_email, profile_phone, profile_gstin
    FROM public.profiles WHERE id = _target_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The customer profile is incomplete'; END IF;

  SELECT COALESCE(MAX((value->>'free_above')::numeric), free_above),
         COALESCE(MAX((value->>'standard')::numeric), standard_shipping),
         COALESCE(MAX((value->>'express')::numeric), express_shipping)
    INTO free_above, standard_shipping, express_shipping
    FROM public.settings WHERE key = 'shipping' AND is_public;

  -- Branch: the godown serving the customer's PIN when branch routing is on, else the default.
  routing_on := COALESCE((SELECT (value->>'branch_routing')::boolean FROM public.settings WHERE key = 'platform_features'), false);
  target_branch := public.default_branch_id();
  IF routing_on THEN
    target_branch := COALESCE((
      SELECT b.id FROM public.branches b
      WHERE b.active AND (_shipping_address->>'pin') = ANY (b.serves_pincodes)
      ORDER BY b.is_default DESC, b.sort_order LIMIT 1), target_branch);
  END IF;
  -- Marketplace ON: an order is fulfilled from its vendors' fulfilment point (a Grain Bazar godown
  -- the vendor stocks, or the vendor's own location). Items from different points are separate orders.
  IF private.marketplace_enabled() THEN
    SELECT array_agg(DISTINCT point) INTO vendor_points FROM (
      SELECT public.vendor_fulfilment_branch(cp.vendor_id) AS point
      FROM jsonb_array_elements(_items) AS item(value)
      JOIN public.catalog_products cp ON cp.id = item.value->>'product_id'
    ) points WHERE point IS NOT NULL;
    IF COALESCE(array_length(vendor_points, 1), 0) > 1 THEN
      RAISE EXCEPTION 'These items are collected from different locations; place them as separate orders';
    END IF;
    IF COALESCE(array_length(vendor_points, 1), 0) = 1 THEN target_branch := vendor_points[1]; END IF;
  END IF;
  IF target_branch IS NULL THEN RAISE EXCEPTION 'No active godown is set up'; END IF;
  -- The order number names its godown, the delivery PIN and the moment it was placed (IST),
  -- e.g. CLK-577522-261026-143215. _order_no from older app versions is no longer used.
  final_order_no := public.next_godown_order_no(target_branch, _shipping_address->>'pin');

  -- Added 14 Nov 2026 (review): every product of the cart locked first, in id order, as every pre-order path locks them
  -- (refresh_incoming_all, Receive purchase), so a checkout and those never wait on each other in a circle.
  PERFORM private.lock_products(ARRAY(SELECT DISTINCT value->>'product_id' FROM jsonb_array_elements(_items) WHERE value->>'product_id' IS NOT NULL));

  FOR line IN SELECT value FROM jsonb_array_elements(_items)
  LOOP
    qty := (line->>'qty')::integer;
    IF qty IS NULL OR qty < 1 THEN RAISE EXCEPTION 'Invalid product quantity'; END IF;
    SELECT * INTO item_product FROM public.catalog_products
      WHERE id = line->>'product_id' AND status = 'approved' AND active
      FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'A product is unavailable'; END IF;
    -- With godown matching on, each godown sells the items of its Zoho price list at that list's
    -- price (a godown without a price list sells every item at the base price).
    product_price := CASE WHEN routing_on
      THEN public.branch_product_price(target_branch, item_product.id)
      ELSE COALESCE((item_product.payload->>'price')::numeric, 0) END;
    IF product_price IS NULL THEN
      RAISE EXCEPTION '% is not sold at your godown. Remove it from the cart to continue.', COALESCE(item_product.payload->>'name', 'An item');
    END IF;
    product_gst := COALESCE((item_product.payload->>'gst')::numeric, 0);
    -- Changed 14 Nov 2026: with pre-orders on, a godown sells its ready stock and then what is arriving.
    ready_now := CASE WHEN routing_on
      THEN COALESCE((SELECT stock FROM public.branch_stock WHERE branch_id = target_branch AND product_id = item_product.id), 0)
      ELSE COALESCE((item_product.payload->>'stock')::numeric, 0) END;
    stock_now := ready_now + CASE WHEN routing_on AND preorder_ok
      THEN COALESCE((SELECT incoming FROM public.branch_stock WHERE branch_id = target_branch AND product_id = item_product.id), 0)
      ELSE 0 END;
    requested_qty := (
      SELECT SUM((requested->>'qty')::integer)
      FROM jsonb_array_elements(_items) AS requested(value)
      WHERE value->>'product_id' = line->>'product_id'
    );
    IF product_price <= 0 OR stock_now < requested_qty THEN
      RAISE EXCEPTION 'A product does not have enough available stock';
    END IF;
    -- 14 Dec 2026 (client: "Do separately upcoming stock"): a line is ready stock (collect now) or upcoming stock
    -- (pre-order, collect after it arrives), never both. Lines from older app versions say neither: ready first, then
    -- arriving, as before.
    kind := lower(COALESCE(line->>'stock', ''));
    IF kind NOT IN ('', 'ready', 'upcoming') THEN RAISE EXCEPTION 'Invalid stock choice'; END IF;
    IF kind = 'ready' AND requested_qty > floor(GREATEST(ready_now, 0)) THEN
      RAISE EXCEPTION 'Only % of % ready now. Order the rest as upcoming stock.', private.qty_text(floor(GREATEST(ready_now, 0))), COALESCE(item_product.payload->>'name', 'An item');
    END IF;
    IF kind = 'upcoming' AND NOT (routing_on AND preorder_ok AND stock_now - ready_now >= requested_qty) THEN
      RAISE EXCEPTION 'Only % of % is coming. Refresh and try again.', private.qty_text(GREATEST(stock_now - ready_now, 0)), COALESCE(item_product.payload->>'name', 'An item');
    END IF;
    IF kind = 'upcoming' OR (kind = '' AND routing_on AND preorder_ok AND requested_qty > floor(GREATEST(ready_now, 0))) THEN any_pre := true; END IF;
    accept := lower(COALESCE(line->>'accept_preorder', '')) = 'true';
    -- Changed 7 Nov 2026: the price includes GST. The line's GST is inside it; line_total is the taxable value.
    line_gross := round(product_price * qty, 2);
    line_gst := CASE WHEN product_gst > 0 THEN round(line_gross * product_gst / (100 + product_gst), 2) ELSE 0 END;
    goods_total := goods_total + line_gross;
    subtotal := subtotal + (line_gross - line_gst);
    gst_amount := gst_amount + line_gst;
    items_json := items_json || jsonb_build_array(jsonb_build_object(
      'product_id', item_product.id,
      'product_name', item_product.payload->>'name',
      'sku', item_product.payload->>'sku',
      'vendor', item_product.payload->>'vendor',
      'vendor_id', item_product.vendor_id,
      'capacity', COALESCE(item_product.payload->>'weight', ''),
      'qty', qty,
      'unit_price', product_price,
      'gst_rate', product_gst,
      'line_total', line_gross - line_gst,
      'accept_preorder', accept,
      'stock', kind
    ));
  END LOOP;

  -- Pickup or home delivery, as the order's godown offers. Pickup is free; delivery uses the
  -- godown's charge (free above its threshold). A delivery request where the godown only offers
  -- pickup becomes a pickup (older app versions always sent 'Standard').
  SELECT * INTO branch_row FROM public.branches WHERE id = target_branch;
  fulfilment := CASE WHEN _shipping_method = 'Pickup' THEN 'Pickup' ELSE 'Standard' END;
  IF fulfilment = 'Standard' AND NOT branch_row.delivery_enabled AND branch_row.pickup_enabled THEN
    fulfilment := 'Pickup';
  END IF;
  IF fulfilment = 'Pickup' AND NOT branch_row.pickup_enabled THEN
    RAISE EXCEPTION 'This godown does not offer pickup; choose home delivery';
  END IF;
  IF fulfilment = 'Standard' AND NOT branch_row.delivery_enabled THEN
    RAISE EXCEPTION 'Home delivery is not available for this address yet';
  END IF;
  -- Changed 7 Nov 2026: free delivery goes by the goods total the customer sees (GST included).
  IF fulfilment = 'Standard' AND (branch_row.free_delivery_above IS NULL OR goods_total < branch_row.free_delivery_above) THEN
    shipping_amount := branch_row.delivery_fee;
  END IF;
  order_total := goods_total + shipping_amount;

  INSERT INTO public.orders (
    order_no, user_id, customer_name, customer_email, customer_phone, customer_gstin,
    vendor_ids, subtotal, discount, gst_amount, shipping, total, advance_due,
    balance_due, paid_amount, payment_method, payment_status, order_status,
    shipping_method, shipping_address, branch_id, prices_include_gst, preorder_ack_at
  ) VALUES (
    final_order_no, _target_user_id, COALESCE(profile_name, ''), COALESCE(profile_email, ''),
    profile_phone, profile_gstin,
    ARRAY(SELECT DISTINCT value->>'vendor_id' FROM jsonb_array_elements(items_json)),
    subtotal, 0, gst_amount, shipping_amount, order_total, 0, order_total, 0,
    _payment_method, 'Pending', 'Placed', fulfilment, _shipping_address, target_branch, true,
    CASE WHEN any_pre THEN now() END
  ) RETURNING id INTO created_order_id;
  -- Stock leaves this order's godown.
  PERFORM set_config('app.branch_id', target_branch, true);

  FOR line IN SELECT value FROM jsonb_array_elements(items_json)
  LOOP
    INSERT INTO public.order_items (
      order_id, product_id, product_name, sku, vendor, vendor_id, qty,
      unit_price, gst_rate, line_total, capacity
    ) VALUES (
      created_order_id, line->>'product_id', line->>'product_name', line->>'sku',
      line->>'vendor', line->>'vendor_id', (line->>'qty')::integer,
      (line->>'unit_price')::numeric, (line->>'gst_rate')::numeric,
      (line->>'line_total')::numeric, COALESCE(line->>'capacity', '')
    ) RETURNING id INTO order_item_id;

    -- Changed 14 Nov 2026: private.take_order_line lowers the stock and takes the batches: ready units first (the oldest
    -- purchase at this order's godown first, FIFO), then arriving units of the godown's pre-order batches, which the
    -- customer agreed to (accept_preorder) unless the tick is not required.
    -- 14 Dec 2026: a ready-stock line takes ready units only; an upcoming-stock line arriving units only.
    took := private.take_order_line(order_item_id, line->>'product_id', target_branch, (line->>'qty')::numeric, routing_on,
      CASE WHEN line->>'stock' = 'ready' THEN 0
           WHEN (line->>'accept_preorder')::boolean OR NOT require_ack THEN (line->>'qty')::numeric ELSE 0 END,
      CASE WHEN line->>'stock' = 'ready' THEN 'checkout_ready' ELSE 'checkout' END,
      line->>'stock' = 'upcoming');
    out_items := out_items || jsonb_build_array(line || jsonb_build_object('ready_qty', took->'ready', 'preorder_qty', took->'preorder',
      'preorder_by', took->'by'));
  END LOOP;

  RETURN jsonb_build_object(
    'order_no', final_order_no, 'subtotal', subtotal, 'discount', 0,
    'gst_amount', gst_amount, 'shipping', shipping_amount,
    'total', order_total, 'goods_total', goods_total, 'prices_include_gst', true, 'items', out_items
  );
END;
$function$;

COMMIT;
NOTIFY pgrst, 'reload schema';
