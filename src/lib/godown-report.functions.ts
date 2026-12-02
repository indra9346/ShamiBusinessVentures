import { createServerFn } from "@tanstack/react-start";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { HELD_STATUS_FILTER } from "@/lib/payment-hold";
import { buildGodownReport, istRange, type ReportItem, type ReportOrder } from "@/lib/godown-report";
import { costCopyBeforeGst } from "@/lib/batches";

/*
 * Admin godown report: reads one period's orders, items, the batches each unit was taken from (their
 * cost before GST), purchase rates (the Zoho item purchase rate kept on each product, for units with no
 * batch), partner commissions and Zoho invoice numbers, and adds them up per godown. Read-only.
 */

function serviceClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) throw new Error("Server configuration is missing the Supabase service settings");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function ensureAdmin(supabase: SupabaseClient<Database>, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error || !data) throw new Error("Administrator access is required");
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const IN_CHUNK = 200;
/** PostgREST hands back at most 1,000 rows a request: read in pages. */
const PAGE = 1000;
const MAX_ORDERS = 20_000;

type BatchCostRow = { id: string; cost_basis: string | null; unit_cost: number | null; unit_cost_ex_gst: number | null; unit_cost_inc_gst: number | null };

/**
 * What the units of each order item cost before GST, from the batches they were taken from (net of units released),
 * the same cost the Batches page uses.
 */
export async function batchCostsForItems(db: SupabaseClient<Database>, itemIds: string[]) {
  const allocations: { order_item_id: string; batch_id: string; reserved_quantity: number; released_quantity: number; unit_cost: number | null }[] = [];
  for (let start = 0; start < itemIds.length; start += IN_CHUNK) {
    const ids = itemIds.slice(start, start + IN_CHUNK);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db.from("order_item_batch_allocations")
        .select("order_item_id,batch_id,reserved_quantity,released_quantity,unit_cost").in("order_item_id", ids).order("id").range(from, from + PAGE - 1);
      if (error) throw new Error("Could not read the batches the orders were taken from");
      for (const row of data ?? []) allocations.push({ ...row, reserved_quantity: Number(row.reserved_quantity), released_quantity: Number(row.released_quantity), unit_cost: row.unit_cost === null ? null : Number(row.unit_cost) });
      if ((data?.length ?? 0) < PAGE) break;
    }
  }
  const batchIds = [...new Set(allocations.map((a) => a.batch_id))];
  const batches = new Map<string, BatchCostRow>();
  for (let start = 0; start < batchIds.length; start += IN_CHUNK) {
    const { data, error } = await db.from("batches").select("id,cost_basis,unit_cost,unit_cost_ex_gst,unit_cost_inc_gst").in("id", batchIds.slice(start, start + IN_CHUNK));
    if (error) throw new Error("Could not read batch costs");
    for (const row of (data ?? []) as BatchCostRow[]) batches.set(row.id, row);
  }
  const costs: Record<string, { qty: number; cost: number }> = {};
  for (const a of allocations) {
    const net = a.reserved_quantity - a.released_quantity;
    const batch = batches.get(a.batch_id);
    if (!(net > 0) || !batch) continue;
    const unit = costCopyBeforeGst(batch as never, a.unit_cost ?? batch.unit_cost);
    if (!(unit >= 0)) continue;
    const seen = costs[a.order_item_id] ?? { qty: 0, cost: 0 };
    costs[a.order_item_id] = { qty: seen.qty + net, cost: Math.round((seen.cost + net * unit) * 100) / 100 };
  }
  return costs;
}

export const godownReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ from: day, to: day, branchId: z.string().trim().max(40).optional() }))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context.supabase, context.userId);
    if (data.to < data.from) throw new Error("The end date is before the start date");
    const db = serviceClient();
    const { fromIso, toIso } = istRange(data.from, data.to);

    const [branchesResult, productsResult] = await Promise.all([
      db.from("branches").select("id,name,code,vendor_id,sort_order").order("sort_order"),
      db.from("catalog_products").select("id,payload").not("vendor_id", "like", "zoho:%"),
    ]);
    if (branchesResult.error || productsResult.error) throw new Error("Could not read godowns and products");

    const readOrderPage = (from: number) => {
      let query = db.from("orders")
        .select("id,order_no,branch_id,created_at,order_status,payment_status,customer_name,subtotal,discount,discount_taxable,gst_amount,shipping,total,paid_amount,zoho_salesorder_id")
        .gte("created_at", fromIso).lt("created_at", toIso).not("order_status", "in", HELD_STATUS_FILTER).order("created_at").order("id");
      if (data.branchId) query = data.branchId === "none" ? query.is("branch_id", null) : query.eq("branch_id", data.branchId);
      return query.range(from, from + PAGE - 1);
    };
    const orderRows: NonNullable<Awaited<ReturnType<typeof readOrderPage>>["data"]> = [];
    for (let from = 0; from < MAX_ORDERS; from += PAGE) {
      const { data: page, error: ordersError } = await readOrderPage(from);
      if (ordersError) throw new Error("Could not read orders");
      orderRows.push(...(page ?? []));
      if ((page?.length ?? 0) < PAGE) break;
    }
    const orderIds = orderRows.map((row) => row.id);

    const items: ReportItem[] = [];
    const commissions: Record<string, number> = {};
    const invoices = new Map<string, string>();
    for (let start = 0; start < orderIds.length; start += IN_CHUNK) {
      const ids = orderIds.slice(start, start + IN_CHUNK);
      const [itemsResult, commissionResult, invoiceResult] = await Promise.all([
        db.from("order_items").select("id,order_id,product_id,product_name,qty,unit_price,line_total").in("order_id", ids),
        db.from("partner_commissions").select("order_item_id,amount,status").in("order_id", ids),
        db.from("zoho_order_invoices").select("order_id,invoice_number,status").in("order_id", ids),
      ]);
      if (itemsResult.error) throw new Error("Could not read order items");
      for (const row of itemsResult.data ?? [])
        items.push({ ...row, qty: Number(row.qty), unit_price: Number(row.unit_price), line_total: Number(row.line_total) });
      for (const row of commissionResult.data ?? [])
        if (row.status !== "cancelled") commissions[row.order_item_id] = Number(row.amount);
      for (const row of invoiceResult.data ?? [])
        if (row.invoice_number) invoices.set(row.order_id, row.status ? `${row.invoice_number} (${row.status})` : row.invoice_number);
    }

    const costs: Record<string, number | null> = {};
    for (const product of productsResult.data ?? []) {
      const payload = (product.payload ?? {}) as Record<string, unknown>;
      const rate = Number(payload["purchasePrice"]);
      costs[product.id] = Number.isFinite(rate) && rate > 0 ? rate : null;
    }

    const batchCosts = await batchCostsForItems(db, items.map((item) => item.id));

    const orders: ReportOrder[] = orderRows.map((row) => ({
      ...row,
      subtotal: Number(row.subtotal), discount: Number(row.discount_taxable ?? row.discount), gst_amount: Number(row.gst_amount),
      shipping: Number(row.shipping), total: Number(row.total), paid_amount: Number(row.paid_amount),
      invoice_number: invoices.get(row.id) ?? null,
    }));
    // Godowns are listed even with no sales; vendor pickup points only when they had orders.
    const branchNames = Object.fromEntries((branchesResult.data ?? []).map((branch) => [branch.id, branch.vendor_id ? `${branch.name} (vendor point)` : branch.name]));
    const godowns = (branchesResult.data ?? [])
      .filter((branch) => !branch.vendor_id && (!data.branchId || branch.id === data.branchId))
      .map((branch) => ({ id: branch.id, name: branch.name, code: branch.code }));
    const report = buildGodownReport({ godowns, orders, items, costs, batchCosts, commissions, branchNames });
    return { ...report, from: data.from, to: data.to, generatedAt: new Date().toISOString(), truncated: orderRows.length >= MAX_ORDERS };
  });
