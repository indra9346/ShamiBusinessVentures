import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { BellRing, CheckCheck, Copy, MessageCircle, PackageCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard } from "@/components/panel/widgets";
import { adminNav } from "@/lib/panel-nav";
import { useApp } from "@/lib/store";
import { useBranches } from "@/lib/branches";
import { buyableUnits } from "@/lib/storefront-promotions";
import { storeCategorySlug } from "@/lib/category-slug";
import {
  backInStockText, deleteStockAlerts, listStockAlerts, onStockAlertsChanged, setStockAlertStatus, STOCK_ALERT_STATUS_LABEL,
  whatsappLink, type StockAlertRequest, type StockAlertStatus,
} from "@/lib/stock-alerts";
import { cn } from "@/lib/utils";

/*
 * Admin › Notify-me Requests (3 Dec 2026, client's list): shoppers who asked to be told when a product (or anything in
 * a category) is back. Nothing goes to them automatically yet. When stock is in, an admin can open a WhatsApp chat
 * with the message ready (sent by hand from the admin's own WhatsApp), then mark the request "Customer told".
 */
export const Route = createFileRoute("/admin/notify-me")({
  head: () => ({ meta: [{ title: "Notify-me Requests | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminNotifyMe,
});

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const FILTERS: { key: StockAlertStatus | "all"; label: string }[] = [
  { key: "open", label: "Waiting" },
  { key: "notified", label: "Customer told" },
  { key: "closed", label: "Closed" },
  { key: "all", label: "All" },
];

function AdminNotifyMe() {
  const { products, user } = useApp();
  const { branches } = useBranches();
  const [requests, setRequests] = useState<StockAlertRequest[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<StockAlertStatus | "all">("open");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const read = () => void listStockAlerts()
      .then((list) => { if (live) { setRequests(list); setFailed(null); } })
      .catch((error: unknown) => { if (live) { setRequests([]); setFailed(error instanceof Error ? error.message : String(error)); } });
    read();
    const stop = onStockAlertsChanged(read);
    return () => { live = false; stop(); };
  }, []);

  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const godownName = (id: string | null) => (id ? branches.find((branch) => branch.id === id)?.name ?? "" : "");
  const list = (requests ?? []).filter((request) => filter === "all" || request.status === filter);
  const open = (requests ?? []).filter((request) => request.status === "open");
  const backNow = open.filter((request) => {
    const product = request.productId ? productById.get(request.productId) : undefined;
    return !!product && buyableUnits(product) > 0;
  });
  const people = new Set(open.map((request) => request.phone)).size;

  const mark = async (ids: string[], status: StockAlertStatus) => {
    setBusy(true);
    try {
      await setStockAlertStatus(ids, status, user?.name ?? "Admin");
      toast.success(status === "notified" ? "Marked as told" : status === "closed" ? "Closed" : "Waiting again");
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (request: StockAlertRequest) => {
    if (!window.confirm(`Delete ${request.name}'s request for ${request.productName || request.category}? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await deleteStockAlerts([request.id]);
      toast.success("Request deleted");
    } catch (error) {
      toast.error("Could not delete", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const productLink = (request: StockAlertRequest) =>
    typeof window === "undefined" ? "" : request.productId
      ? `${window.location.origin}/product/${encodeURIComponent(request.productId)}`
      : `${window.location.origin}/categories/${storeCategorySlug(request.category)}`;

  return (
    <PanelLayout items={adminNav} tone="admin" title="Notify-me Requests" subtitle="Shoppers waiting for an out-of-stock product. Nothing is sent to them automatically yet">
      {failed && (
        <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          The requests could not be read ({failed}). If this is new, the database change for Notify-me has not been applied yet.
        </p>
      )}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Waiting" value={String(open.length)} description={`${people} ${people === 1 ? "person" : "people"}`} icon={BellRing} onClick={() => setFilter("open")} />
        <StatCard label="Back in stock now" value={String(backNow.length)} description="Waiting, and the product can be bought again" icon={PackageCheck} highlight={backNow.length > 0} onClick={() => setFilter("open")} />
        <StatCard label="Customers told" value={String((requests ?? []).filter((request) => request.status === "notified").length)} icon={CheckCheck} onClick={() => setFilter("notified")} />
      </div>

      <Panel
        title="Requests"
        action={
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
            {FILTERS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key)}
                aria-pressed={filter === option.key}
                className={cn("rounded-full border px-3 py-1 text-xs font-semibold", filter === option.key ? "border-navy bg-navy text-white" : "border-border bg-white text-navy hover:border-gold")}
              >
                {option.label}
              </button>
            ))}
          </div>
        }
      >
        {requests === null ? (
          <p className="text-sm text-slate">Loading…</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-slate">{filter === "open" ? "Nobody is waiting." : "None."}</p>
        ) : (
          <ul className="divide-y divide-border">
            {list.map((request) => {
              const product = request.productId ? productById.get(request.productId) : undefined;
              const inStock = !!product && buyableUnits(product) > 0;
              const what = request.productName || `anything in ${request.category}`;
              const chat = whatsappLink(request.phone, backInStockText(request.name, request.productName || request.category, productLink(request)));
              return (
                <li key={request.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-navy">
                      {request.productId ? (
                        <Link to="/admin/products/$id" params={{ id: request.productId }} className="hover:text-gold">{what}</Link>
                      ) : what}
                      {request.status === "open" && (
                        <span className={cn("ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold", inStock ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600")}>
                          {inStock ? "In stock now" : "Still out of stock"}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-slate">
                      {request.name} · <span className="font-mono">{request.phone}</span>
                      {godownName(request.branchId) && <> · {godownName(request.branchId)}</>} · asked {when(request.createdAt)}
                    </p>
                    {request.status !== "open" && (
                      <p className="mt-0.5 text-xs text-slate">
                        {STOCK_ALERT_STATUS_LABEL[request.status]}{request.handledByName ? ` by ${request.handledByName}` : ""}{request.handledAt ? `, ${when(request.handledAt)}` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {chat && (
                      <a href={chat} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-emerald-600/40 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100">
                        <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                      </a>
                    )}
                    <button type="button" onClick={() => void navigator.clipboard?.writeText(request.phone).then(() => toast.success("Number copied"))} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold" aria-label={`Copy ${request.name}'s number`}>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </button>
                    {request.status === "open" ? (
                      <>
                        <button type="button" disabled={busy} onClick={() => void mark([request.id], "notified")} className="h-9 rounded-md bg-navy px-3 text-xs font-bold text-white hover:bg-midnight disabled:opacity-50">Mark told</button>
                        <button type="button" disabled={busy} onClick={() => void mark([request.id], "closed")} className="h-9 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">Close</button>
                      </>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => void mark([request.id], "open")} className="h-9 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">Back to waiting</button>
                    )}
                    <button type="button" disabled={busy} onClick={() => void remove(request)} className="grid h-9 w-9 place-items-center rounded-md text-danger hover:bg-red-50 disabled:opacity-50" aria-label={`Delete ${request.name}'s request`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-4 text-[11px] text-slate">
          Each shopper ticked that we may message them on WhatsApp or SMS about this. Automatic messages are not switched on: the WhatsApp button opens a chat with the message ready, sent from your own WhatsApp.
        </p>
      </Panel>
    </PanelLayout>
  );
}
