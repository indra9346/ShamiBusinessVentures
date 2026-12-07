import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { cleanMyDailyLimits, type DailyLimit, type MyDailyLimit } from "@/lib/daily-limit-rules";

export * from "@/lib/daily-limit-rules";

/*
 * Daily order limits (7 Dec 2026): admins set and remove them through the database's functions, which also write the
 * order-controls log; the database refuses the checkout itself. Shoppers read public.my_daily_limits so the cart can
 * say so first. The static demo has none.
 */
const fail = (error: { message: string } | null, fallback: string) => { if (error) throw new Error(error.message || fallback); };

const listeners = new Set<() => void>();
export function onDailyLimitsChanged(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const changed = () => listeners.forEach((listener) => listener());

export async function listDailyLimits(): Promise<DailyLimit[]> {
  if (STATIC_DATA_MODE) return [];
  const [{ data: rows, error }, { data: members, error: memberError }] = await Promise.all([
    supabase.from("daily_order_limits").select("*").order("product_name").limit(2000),
    supabase.from("daily_order_limit_customers").select("limit_id,user_id").limit(20000),
  ]);
  fail(error ?? memberError, "Could not read the daily limits");
  const byLimit = new Map<number, string[]>();
  for (const member of members ?? []) byLimit.set(Number(member.limit_id), [...(byLimit.get(Number(member.limit_id)) ?? []), member.user_id]);
  return (rows ?? []).map((row) => ({
    id: Number(row.id), productId: row.product_id, productName: row.product_name,
    maxOrders: row.max_orders === null ? null : Number(row.max_orders), maxQty: row.max_qty === null ? null : Number(row.max_qty),
    allCustomers: row.all_customers, note: row.note, byName: row.created_by_name, updatedAt: row.updated_at,
    customerIds: byLimit.get(Number(row.id)) ?? [],
  }));
}

/** Sets a limit for one item (or all items: productId null), for everybody (no customers) or the chosen customers. */
export async function setDailyLimit(input: { productId: string | null; maxOrders: number | null; maxQty: number | null; customerIds: string[]; note: string }) {
  const { data, error } = await supabase.rpc("admin_set_daily_limit", {
    _product_id: input.productId, _max_orders: input.maxOrders, _max_qty: input.maxQty,
    _user_ids: input.customerIds.length ? input.customerIds : null, _note: input.note,
  });
  fail(error, "Could not save the limit");
  changed();
  return Number(data);
}

/** Changes a limit in place: orders a day, units a day and the note (same item, same customers). */
export async function updateDailyLimit(input: { id: number; maxOrders: number | null; maxQty: number | null; note: string }) {
  const { error } = await supabase.rpc("admin_update_daily_limit", { _id: input.id, _max_orders: input.maxOrders, _max_qty: input.maxQty, _note: input.note });
  fail(error, "Could not change the limit");
  changed();
}

/** Removes a limit, or only some of its chosen customers. */
export async function removeDailyLimit(id: number, customerIds?: string[]) {
  const { error } = await supabase.rpc("admin_remove_daily_limit", { _id: id, _user_ids: customerIds?.length ? customerIds : null });
  fail(error, "Could not remove the limit");
  changed();
}

/** The limits that apply to the shopper now, with what they used today (read again when they sign in or out). */
export function useMyDailyLimits(userId: string | null | undefined) {
  const [limits, setLimits] = useState<MyDailyLimit[]>([]);
  useEffect(() => {
    if (STATIC_DATA_MODE) return undefined;
    let stopped = false;
    void supabase.rpc("my_daily_limits").then(({ data, error }) => {
      if (!stopped && !error) setLimits(cleanMyDailyLimits(data));
    });
    return () => { stopped = true; };
  }, [userId]);
  return limits;
}
