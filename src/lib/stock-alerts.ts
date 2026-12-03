import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { cleanAlertName, cleanMobile, type StockAlertRequest, type StockAlertStatus } from "@/lib/stock-alert-rules";

export * from "@/lib/stock-alert-rules";

/*
 * "Notify me when available" requests (3 Dec 2026): sent by shoppers through public.request_stock_alert, read and
 * handled by admins. The static demo keeps them in this browser so the pages can be tried without a database.
 */
type Row = Database["public"]["Tables"]["stock_alert_requests"]["Row"];
const DEMO_KEY = "gb-demo-stock-alerts";
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Called when requests change (sent here, or handled by an admin on this page). */
export function onStockAlertsChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The godown's name is filled in by the page from the godown list (branchName stays empty here). */
function fromRow(row: Row): StockAlertRequest {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    category: row.category,
    branchId: row.branch_id,
    branchName: "",
    name: row.name,
    phone: row.phone,
    consent: row.consent,
    status: (["open", "notified", "closed"].includes(row.status) ? row.status : "open") as StockAlertStatus,
    note: row.note,
    handledByName: row.handled_by_name,
    handledAt: row.handled_at,
    createdAt: row.created_at,
  };
}

function readDemo(): StockAlertRequest[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(DEMO_KEY) ?? "[]") as StockAlertRequest[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function writeDemo(list: StockAlertRequest[]) {
  window.localStorage.setItem(DEMO_KEY, JSON.stringify(list));
}

export type StockAlertAsk = {
  productId?: string | undefined;
  productName?: string | undefined;
  category: string;
  branchId?: string | undefined;
  branchName?: string | undefined;
  name: string;
  phone: string;
  consent: boolean;
};

/** Sends a request. Returns "requested" or "already_requested"; throws with a plain message when refused. */
export async function requestStockAlert(ask: StockAlertAsk): Promise<string> {
  if (STATIC_DATA_MODE) {
    const phone = cleanMobile(ask.phone);
    if (!phone) throw new Error("Enter a valid 10-digit mobile number");
    const list = readDemo();
    const same = list.some((r) => r.status === "open" && r.phone === phone && (r.productId ?? "") === (ask.productId ?? "") && r.category.toLowerCase() === ask.category.toLowerCase());
    if (same) return "already_requested";
    list.unshift({
      id: crypto.randomUUID(), productId: ask.productId ?? null, productName: ask.productName ?? "", category: ask.category,
      branchId: ask.branchId ?? null, branchName: ask.branchName ?? "", name: cleanAlertName(ask.name), phone, consent: true,
      status: "open", note: "", handledByName: "", handledAt: null, createdAt: new Date().toISOString(),
    });
    writeDemo(list);
    changed();
    return "requested";
  }
  const { data, error } = await supabase.rpc("request_stock_alert", {
    _product_id: ask.productId ?? null,
    _category: ask.category,
    _name: cleanAlertName(ask.name),
    _phone: ask.phone,
    _branch_id: ask.branchId ?? null,
    _consent: ask.consent,
  });
  if (error) {
    // Before the database change is applied the function does not exist yet: say so plainly instead of a code.
    if (/request_stock_alert|schema cache|PGRST202/i.test(error.message)) throw new Error("This is not switched on yet. Please call or WhatsApp us.");
    throw new Error(error.message);
  }
  changed();
  return String(data ?? "requested");
}

/** Every request, newest first (admins). */
export async function listStockAlerts(): Promise<StockAlertRequest[]> {
  if (STATIC_DATA_MODE) return readDemo();
  const { data, error } = await supabase
    .from("stock_alert_requests")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => fromRow(row));
}

/** Marks requests as told / closed / waiting again (admins). */
export async function setStockAlertStatus(ids: string[], status: StockAlertStatus, byName: string): Promise<void> {
  if (!ids.length) return;
  const handledAt = status === "open" ? null : new Date().toISOString();
  const handledBy = status === "open" ? "" : byName;
  if (STATIC_DATA_MODE) {
    writeDemo(readDemo().map((r) => (ids.includes(r.id) ? { ...r, status, handledAt, handledByName: handledBy } : r)));
    changed();
    return;
  }
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("stock_alert_requests")
    .update({ status, handled_at: handledAt, handled_by_name: handledBy, handled_by: status === "open" ? null : auth.user?.id ?? null })
    .in("id", ids);
  if (error) throw new Error(error.message);
  changed();
}

export async function deleteStockAlerts(ids: string[]): Promise<void> {
  if (!ids.length) return;
  if (STATIC_DATA_MODE) {
    writeDemo(readDemo().filter((r) => !ids.includes(r.id)));
    changed();
    return;
  }
  const { error } = await supabase.from("stock_alert_requests").delete().in("id", ids);
  if (error) throw new Error(error.message);
  changed();
}
