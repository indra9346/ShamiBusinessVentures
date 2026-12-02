-- 2 Dec 2026: report accuracy (client: "reports are not proper", "filter for reports need properly").
-- Built from the LIVE definitions read with pg_get_functiondef on 2 Dec 2026 (read-only), changing only the lines marked.
--
-- 1. partner_commission_lines: leaves out checkouts that were never paid (12 "Payment Expired" checkouts,
--    Rs 2,70,222.84, were listed as orders on the partner's Commissions page and the admin Partners table).
-- 2. private.net_month_rows (monthly profit share, Type 2): a unit's cost is the cost of the batch it was taken from,
--    not today's Zoho purchase rate (Sugar S1: rate Rs 2,491.23 vs batch Rs 2,527.50, sold at Rs 2,520 ex-GST, so a
--    Rs 7.50 loss a bag read as Rs 28.77 profit). No month has been closed yet, so only open months change.
-- Grants and owners stay as they are (CREATE OR REPLACE keeps them).

BEGIN;

CREATE OR REPLACE FUNCTION public.partner_commission_lines(_month date)
 RETURNS TABLE(order_item_id uuid, order_no text, placed_at timestamp with time zone, order_status text, payment_status text, customer_name text, pin text, product_name text, qty integer, line_total numeric, kind text, rate numeric, amount numeric, status text, partner_id uuid, paid_amount numeric, due_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := public.current_partner_id();
  is_admin boolean := public.has_role(auth.uid(), 'admin');
BEGIN
  IF auth.uid() IS NULL OR (me IS NULL AND NOT is_admin) THEN
    RAISE EXCEPTION 'Only channel partners and administrators can view commissions';
  END IF;
  RETURN QUERY
  SELECT c.order_item_id, c.order_no, c.placed_at, o.order_status, o.payment_status, o.customer_name,
    COALESCE(o.shipping_address->>'pin', ''), c.product_name, c.qty, c.line_total, c.kind, c.rate, c.amount, c.status, c.partner_id,
    private.commission_settled(c.order_item_id),
    private.commission_payable(c.order_item_id, c.amount, c.qty, c.status) - private.commission_settled(c.order_item_id)
  FROM public.partner_commissions c
  JOIN public.orders o ON o.id = c.order_id
  WHERE (is_admin OR c.partner_id = me)
    -- 2 Dec 2026: checkouts never paid ("Awaiting Payment", "Payment Expired") are not orders.
    AND o.order_status NOT IN ('Awaiting Payment', 'Payment Expired')
    AND (c.placed_at AT TIME ZONE 'Asia/Kolkata')::date >= date_trunc('month', _month)::date
    AND (c.placed_at AT TIME ZONE 'Asia/Kolkata')::date < (date_trunc('month', _month) + interval '1 month')::date
  ORDER BY c.placed_at DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION private.net_month_rows(_branch_id text, _month date)
 RETURNS TABLE(row_kind text, order_item_id uuid, order_id uuid, order_no text, product_name text, qty numeric, sales numeric, coupon numeric, cost numeric, delivery numeric, cost_known boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH counted AS (
    SELECT l.order_item_id, (array_agg(l.order_id))[1] AS order_id, (array_agg(l.order_no))[1] AS order_no,
      (array_agg(l.product_name))[1] AS product_name, sum(l.qty) AS qty, sum(l.sales) AS sales, sum(l.coupon) AS coupon,
      sum(l.cost) AS cost, sum(l.delivery) AS delivery, bool_and(l.cost_known) AS cost_known
    FROM public.partner_statement_lines l
    JOIN public.partner_month_statements s ON s.id = l.statement_id
    WHERE s.branch_id = _branch_id AND s.month < _month AND s.status = 'closed'
    GROUP BY l.order_item_id
  ), delivered_before AS (
    SELECT k.order_id, sum(k.delivery) AS delivery FROM counted k GROUP BY k.order_id
  ), live AS (
    SELECT c.order_item_id, c.order_id, c.order_no, c.product_name, c.qty AS full_qty, c.status, c.earned_at, c.line_total, o.shipping,
      GREATEST(0, c.qty - COALESCE((SELECT sum(r.quantity) FROM public.return_requests r
        WHERE r.order_item_id = c.order_item_id AND r.refund_status = 'Refunded'), 0)) AS net_qty,
      COALESCE(i.coupon_share, 0) AS coupon_share, COALESCE(i.gst_rate, 0) AS gst_rate,
      -- 2 Dec 2026: the cost of a unit is what the batch it was taken from cost before GST (the cost the Batches page and
      -- the Godown Report use); the product's purchase rate today only when the line has no batch.
      COALESCE(
        (SELECT round(sum(GREATEST(0, a.reserved_quantity - a.released_quantity)
            * CASE WHEN b.cost_basis = 'inc_gst' AND COALESCE(b.unit_cost_ex_gst, 0) > 0 AND COALESCE(b.unit_cost_inc_gst, 0) > 0 THEN
                CASE WHEN abs(COALESCE(a.unit_cost, b.unit_cost) - b.unit_cost_ex_gst) < 0.005 OR abs(COALESCE(a.unit_cost, b.unit_cost) - b.unit_cost_inc_gst) < 0.005
                  THEN b.unit_cost_ex_gst ELSE COALESCE(a.unit_cost, b.unit_cost) * b.unit_cost_ex_gst / b.unit_cost_inc_gst END
              ELSE COALESCE(a.unit_cost, b.unit_cost) END)
            / NULLIF(sum(GREATEST(0, a.reserved_quantity - a.released_quantity)), 0), 4)
          FROM public.order_item_batch_allocations a JOIN public.batches b ON b.id = a.batch_id
          WHERE a.order_item_id = c.order_item_id AND a.reserved_quantity > a.released_quantity),
        (SELECT CASE WHEN p.payload->>'purchasePrice' ~ '^[0-9]+(\.[0-9]+)?$' THEN (p.payload->>'purchasePrice')::numeric END
        FROM public.catalog_products p WHERE p.id = c.product_id)) AS rate
    FROM public.partner_commissions c
    JOIN public.orders o ON o.id = c.order_id
    LEFT JOIN public.order_items i ON i.id = c.order_item_id
    WHERE c.branch_id = _branch_id AND c.kind = 'net_profit'
  ), sale AS (
    SELECT l.*, row_number() OVER (PARTITION BY l.order_id ORDER BY l.order_item_id) AS nth
    FROM live l
    LEFT JOIN counted k ON k.order_item_id = l.order_item_id
    WHERE l.status = 'earned' AND l.earned_at >= private.ist_month_start(_month) AND l.earned_at < private.ist_month_end(_month)
      AND COALESCE(k.qty, 0) = 0
  )
  SELECT 'sale'::text, s.order_item_id, s.order_id, s.order_no, s.product_name, s.net_qty::numeric,
    CASE WHEN s.full_qty > 0 THEN round(s.line_total * s.net_qty / s.full_qty, 2) ELSE 0 END,
    CASE WHEN s.full_qty > 0 THEN round((s.coupon_share * 100 / (100 + s.gst_rate)) * s.net_qty / s.full_qty, 2) ELSE 0 END,
    CASE WHEN s.rate > 0 THEN round(s.rate * s.net_qty, 2) ELSE 0 END,
    CASE WHEN s.nth = 1 AND COALESCE(d.delivery, 0) = 0 THEN s.shipping ELSE 0 END,
    COALESCE(s.rate > 0, false)
  FROM sale s
  LEFT JOIN delivered_before d ON d.order_id = s.order_id
  UNION ALL
  SELECT 'correction'::text, k.order_item_id, k.order_id, k.order_no, k.product_name, z.diff,
    round(k.sales * z.diff / k.qty, 2), round(k.coupon * z.diff / k.qty, 2), round(k.cost * z.diff / k.qty, 2),
    CASE WHEN z.gone THEN -k.delivery ELSE 0 END, k.cost_known
  FROM counted k
  LEFT JOIN live l ON l.order_item_id = k.order_item_id
  CROSS JOIN LATERAL (
    SELECT NOT COALESCE(l.status = 'earned', false) AS gone,
      CASE WHEN l.status = 'earned' THEN l.net_qty ELSE 0 END - k.qty AS diff
  ) z
  WHERE k.qty > 0 AND (z.diff <> 0 OR (z.gone AND k.delivery <> 0))
$function$;

NOTIFY pgrst, 'reload schema';

COMMIT;
