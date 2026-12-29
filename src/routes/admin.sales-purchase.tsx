import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeftRight, Bookmark, BookmarkPlus, Check, ChevronDown, Columns2, Download, IndianRupee, Link2, ListChecks, Pencil, RefreshCcw, Rows3, RotateCcw, Scale, Search, Settings2,
  ShoppingCart, SlidersHorizontal, Star, Trash2, Truck, X,
} from "lucide-react";
import { toast } from "sonner";
import { useZohoLive } from "@/hooks/use-zoho-live";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { LinkBoard } from "@/components/reports/LinkBoard";
import { Marker } from "@/components/reports/Marks";
import { ThinScroll } from "@/components/panel/ThinScroll";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import { usePaged } from "@/components/panel/pager";
import {
  PeriodPicker, ShowBySwitch, SyncBar, btnGhost, btnPrimary, dmy, inputCls, inr, syncedText, td, tdR, th, thR, usePeriodPick, type ShowBy,
} from "@/components/reports/RegisterParts";
import { adminNav } from "@/lib/panel-nav";
import { downloadCSV } from "@/lib/export-utils";
import type { GstDoc } from "@/lib/gst";
import { addDays, presetOf } from "@/lib/period-buckets";
import type { BillCopy, PaymentReceived, PurchaseOrder, ZohoContactLite } from "@/lib/purchase-orders";
import {
  loadBills, loadContacts, loadLorryLinks, loadPaymentsReceived, loadPurchaseOrders, loadPurchaseState, loadSalesDocs, loadStockBatches, purchaseSyncMessage,
  saveLorryLinks, syncPurchasesNow, type PurchaseSyncState,
} from "@/lib/registers-data";
import type { LorryLinks } from "@/lib/registers";
import {
  DEFAULT_SIDE_FIELDS, RESULT_KINDS, SIDE_DATE_KEYS, SIDE_FIELDS, chosenFields, compareByPeriod, countedText, loadWindow, sideBySide, sideCsv, sideTotals,
  stockNumbers, type MatchKind, type PayState, type ResultKind, type SideField, type SideFilter, type SideRow, type StockBatchLite,
} from "@/lib/side-by-side";
import {
  connectChanges, connectMany, disconnectChanges, pairedNow, strongSuggestions, suggestLinks, undoChanges, type LinkChanges,
} from "@/lib/side-links";
import {
  EMPTY_SIDE_STORE, MAX_TEMPLATE_NAME, NO_SIDE_FILTERS, SIDE_TEMPLATES_SETTING, deleteSideTemplate, periodOfScreen, readSideTemplates, renameSideTemplate,
  saveSideTemplate, setDefaultSideTemplate, templateIsOn, templateSummary, type SideFilters, type SideLayout, type SideTemplate, type SideTemplateStore,
  type SideView, type TemplatePeriod,
} from "@/lib/side-by-side-templates";
import { cn } from "@/lib/utils";

/*
 * Admin › Reports › Sales & purchase side by side (client, 14 Dec 2026, on the sales and purchase registers: "this both
 * also side by side need to be trackable on any specific day and also the fully fledged custom selections ... with
 * respect to the fields side by side ... all cases and accurately based on filters here also").
 *
 * Any day (or week, month, quarter, year, last 7/30 days, any two dates): each lorry's purchase order on the left and
 * its sale invoice on the right, on one line, with the fields the admin picks for each side; or the two lists next to
 * each other. A lorry is in the period of its PO date, its sale with it whatever the invoice date (client, 14 Dec 2026:
 * "this is only for Purchase No date, only current monthly wise"); a sale with no PO by its own date. Every filter
 * applies to both sides; a half that does not pass them is shown faded, for reference, and is not in the totals. Day-by-day comparison with the
 * running difference, and the file with exactly the chosen fields. Live with Zoho while open.
 */
export const Route = createFileRoute("/admin/sales-purchase")({
  head: () => ({ meta: [{ title: "Sales & purchase side by side | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: SalesPurchase,
});

const DATE_KEYS = SIDE_DATE_KEYS;
// Long texts are cut short on screen (the whole text shows on hover and is in the file).
const LONG_KEYS = new Set(["p_vendor", "s_customer", "p_items", "s_items", "p_payments", "s_receipts", "p_bills", "p_treatment", "s_treatment"]);
const Clip = ({ k, text }: { k: string; text: string }) => (LONG_KEYS.has(k) && text.length > 22 ? <span className="block max-w-[11rem] truncate" title={text}>{text}</span> : <>{text}</>);
/** A cell's words, with a highlighter on what matters (client, 14 Dec 2026): days late and the delay cost in red, the
 * profit green, a loss red, a rotation (T.O.T) blue. */
function marked(x: SideField, r: SideRow, text: string): ReactNode {
  const v = x.value(r);
  if ((x.key === "days_late" || x.key === "delay_cost") && typeof v === "number" && v > 0) return <Marker tone="red" className="font-semibold text-red-900">{text}</Marker>;
  if (x.key === "profit" && typeof v === "number") return <Marker tone={Math.abs(v) < 1 ? "sky" : v > 0 ? "green" : "red"} className="font-semibold">{text}</Marker>;
  return <Clip k={x.key} text={text} />;
}
type Layout = SideLayout;
type Filters = SideFilters;
const NO_FILTERS: Filters = NO_SIDE_FILTERS;
const LOCAL_SIDE_TEMPLATES = "gb-side-templates";

// ---- Templates (client, 14 Dec 2026: "make those as a default and kept active ... name it to Template"): kept in the
// database setting "side_by_side_templates" so every admin sees them on any device (in the preview, in this browser).
async function loadSideTemplates(): Promise<SideTemplateStore> {
  if (STATIC_DATA_MODE) {
    try { return readSideTemplates(JSON.parse(localStorage.getItem(LOCAL_SIDE_TEMPLATES) ?? "null")); } catch { return EMPTY_SIDE_STORE; }
  }
  const { data, error } = await supabase.from("settings").select("value").eq("key", SIDE_TEMPLATES_SETTING).maybeSingle();
  if (error) throw new Error(error.message);
  return readSideTemplates(data?.value);
}
/** Reads the saved templates again (another admin may have changed them), changes them and saves. */
async function changeSideTemplates(change: (store: SideTemplateStore) => SideTemplateStore | { problem: string }): Promise<SideTemplateStore | { problem: string }> {
  let fresh: SideTemplateStore;
  try { fresh = await loadSideTemplates(); } catch { return { problem: "Could not read the templates. Check your connection and try again." }; }
  const next = change(fresh);
  if ("problem" in next) return next;
  if (STATIC_DATA_MODE) {
    try { localStorage.setItem(LOCAL_SIDE_TEMPLATES, JSON.stringify(next)); } catch { return { problem: "This browser could not keep the template." }; }
    return next;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: SIDE_TEMPLATES_SETTING, value: next as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  return error ? { problem: "Could not save the template. Check your connection and try again." } : next;
}
async function adminName() {
  if (STATIC_DATA_MODE) return "Office Admin";
  try {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    return String(user?.user_metadata?.["full_name"] || user?.email || "Admin");
  } catch {
    return "Admin";
  }
}
const newId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const savedAt = (iso: string) => {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? new Date(at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
};
const amount = (text: string) => {
  const n = Number(text.replace(/[₹,\s]/g, ""));
  return text.trim() && Number.isFinite(n) ? n : null;
};

/** A field's value as shown on screen. */
function shown(f: SideField, r: SideRow) {
  const v = f.value(r);
  if (f.key === "stock" && !v) return "—";
  if (v === null || v === "") return f.money ? "—" : "";
  if (f.money && typeof v === "number") return inr(v);
  if (DATE_KEYS.has(f.key) && typeof v === "string") return v.split(" + ").map(dmy).join(" + ");
  if (typeof v === "number") return v.toLocaleString("en-IN");
  return v;
}
// The stock number (or lorry number) stays in view while the table scrolls sideways.
const PINNABLE = new Set(["stock", "lorry"]);
const pinKeyOf = (fields: SideField[]) => (fields[0] && PINNABLE.has(fields[0].key) ? fields[0].key : "");
const money = (n: unknown) => (typeof n === "number" ? (n < 0 ? "text-danger" : n > 0 ? "text-emerald-700" : "") : "");
const COLOURED = new Set(["difference", "profit", "profit_wo"]);
const resultTone = (text: string) => (text.startsWith("Profit") ? "font-semibold text-emerald-700" : text.startsWith("Loss") ? "font-semibold text-danger" : text.startsWith("Rotation") ? "font-semibold text-amber-700" : "");
const purchaseFaded = (r: SideRow) => !!r.purchase && !r.purchase.counted;
const saleFaded = (r: SideRow) => r.sales.length > 0 && !r.sales.some((s) => s.counted);
// Smaller cells than the registers, so both sides fit on a laptop screen.
const cTh = "px-2 py-1.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-slate whitespace-nowrap";
const cThR = cn(cTh, "text-right");
const cTd = "px-2 py-1.5 text-[13px] whitespace-nowrap";
const cTdR = cn(cTd, "text-right tabular-nums");
// The lorry number stays in view while the table scrolls sideways.
// It is opaque, with a soft edge, so the columns that slide under it never look like cut-off numbers.
const pin = "sticky left-0 z-[2] shadow-[4px_0_6px_-4px_rgb(0_0_0/0.18)]";
/** A long label in the pinned column wraps on a phone, or it would widen the column over half the screen. */
const pinLabel = "block w-[6.5rem] whitespace-normal sm:w-auto sm:whitespace-nowrap";
const sideTone = { purchase: "bg-sky-50 text-sky-900", sale: "bg-emerald-50 text-emerald-900", line: "bg-ivory text-navy" } as const;
const sideTitle = { purchase: "Purchase · Zoho purchase order", sale: "Sale · Zoho invoice", line: "" } as const;
const LINE_TITLE = "Payment dates · profit & loss";

function SalesPurchase() {
  const pick = usePeriodPick("day");
  const { range, valid, today } = pick;
  const [pos, setPos] = useState<PurchaseOrder[] | null>(null);
  const [docs, setDocs] = useState<GstDoc[]>([]);
  const [bills, setBills] = useState<BillCopy[]>([]);
  const [payments, setPayments] = useState<PaymentReceived[]>([]);
  const [contacts, setContacts] = useState<Map<string, ZohoContactLite>>(new Map());
  const [links, setLinks] = useState<LorryLinks>({});
  const [batches, setBatches] = useState<StockBatchLite[]>([]);
  const [linkBusy, setLinkBusy] = useState(false);
  const [state, setState] = useState<PurchaseSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setF((current) => ({ ...current, [key]: value }));
  const [fields, setFields] = useState<string[]>(DEFAULT_SIDE_FIELDS);
  const [layout, setLayout] = useState<Layout>("pairs");
  const [choosing, setChoosing] = useState(false);
  const [showBy, setShowBy] = useState<ShowBy>("");

  // The page opens with the default template (★), else the usual fields; a template keeps any other choice.
  const saveFields = (next: string[]) => setFields(chosenFields(next).map((x) => x.key));
  const saveLayout = (next: Layout) => setLayout(next);

  // Templates: named sets of fields (and, if chosen, filters, period and totals); the page opens with the default one.
  const [templates, setTemplates] = useState<SideTemplateStore>(EMPTY_SIDE_STORE);
  const [templatesFailed, setTemplatesFailed] = useState(false);
  const [templateMode, setTemplateMode] = useState<"" | "new" | "manage">("");
  const applyPeriod = (period: TemplatePeriod | null) => {
    if (!period) return;
    if ("preset" in period) pick.applyPreset(period.preset);
    else if ("mode" in period) { pick.setAnchor(today); pick.setMode(period.mode); }
    else pick.showDates(period.from, period.to);
  };
  const applyTemplate = (t: SideTemplate) => {
    saveFields(t.fields);
    saveLayout(t.layout);
    if (t.keepsView) {
      setF(t.filters);
      setShowBy(t.showBy);
      applyPeriod(t.period);
    }
  };
  useEffect(() => {
    let alive = true;
    void loadSideTemplates().then((store) => {
      if (!alive) return;
      setTemplates(store);
      const first = store.templates.find((t) => t.id === store.defaultId);
      if (first) applyTemplate(first);
    }).catch(() => { if (alive) setTemplatesFailed(true); });
    return () => { alive = false; };
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The other half of a lorry bought or sold on another day is read too (60 days either side): a lorry of the period
  // sold later still has its sale, and a sale of an earlier lorry is known to belong to that lorry's month.
  const span = useMemo(() => loadWindow(range, today), [range, today]);
  const load = useCallback(async () => {
    if (!valid) return;
    try {
      const [p, d, b, m, l, c, s, k] = await Promise.all([
        loadPurchaseOrders(span.from, span.to), loadSalesDocs(span.from, span.to), loadBills(addDays(span.from, -7)), loadPaymentsReceived(span.from),
        loadLorryLinks(), loadContacts(), loadPurchaseState(), loadStockBatches().catch(() => [] as StockBatchLite[]),
      ]);
      setPos(p); setDocs(d); setBills(b); setPayments(m); setLinks(l); setContacts(c); setState(s); setBatches(k); setFailed(null);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : "could not read");
      setPos((current) => current ?? []);
    }
  }, [span.from, span.to, valid]);
  // Zoho changes show by themselves (client, 14 Dec 2026: "2-way sync accurately in realtime").
  const live = useZohoLive(load);
  useEffect(() => { void load(); }, [load]);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened) return;
    setOpened(true);
    void syncPurchasesNow(false, true).then((r) => {
      const p = r.purchases ?? {};
      if ((p.changed ?? 0) + (p.read ?? 0) + (p.bills?.changed ?? 0) + (p.payments?.changed ?? 0) + (r.sales?.changed ?? 0) > 0) void load();
    }).catch(() => undefined);
  }, [opened, load]);

  const sync = async (full: boolean) => {
    setSyncing(true);
    try {
      const message = purchaseSyncMessage(await syncPurchasesNow(full));
      if (message.ok) toast.success(message.text); else toast.error(message.text);
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Zoho could not be reached");
    } finally {
      setSyncing(false);
    }
  };

  const stock = useMemo(() => (pos ? stockNumbers(pos, bills, batches) : new Map<string, string>()), [pos, bills, batches]);
  const input = useMemo(() => (pos ? { pos, docs, bills, payments, contacts, links, stock } : null), [pos, docs, bills, payments, contacts, links, stock]);
  // Everything in the period (for the filter lists), then with the filters.
  const base = useMemo(() => (input && valid ? sideBySide(input, { from: range.from, to: range.to }, today) : []), [input, valid, range.from, range.to, today]);
  const filter: SideFilter = useMemo(() => ({
    from: range.from, to: range.to, location: f.location, vendor: f.vendor, customer: f.customer, pay: f.pay, match: f.match, treatment: f.treatment,
    item: f.item, search: f.search, min: amount(f.min), max: amount(f.max), returns: f.returns, result: f.result,
  }), [range.from, range.to, f]);
  const rows = useMemo(() => (input && valid ? sideBySide(input, filter, today) : []), [input, valid, filter, today]);
  const t = sideTotals(rows);
  // Zoho-style pages: the admin picks how many lines a page shows (bottom right). The totals are the whole period's.
  const paged = usePaged(rows, "side-by-side", 100);

  // Linking a purchase order to its sale invoice by hand (the lorry ledger's own links: both pages agree).
  const suggestions = useMemo(() => (layout === "link" ? suggestLinks(rows) : []), [layout, rows]);
  const strong = useMemo(() => strongSuggestions(suggestions, links), [suggestions, links]);
  const saveLinks = async (changes: LinkChanges, done: string) => {
    if (!Object.keys(changes).length) return;
    const back = undoChanges(links, changes);
    setLinkBusy(true);
    try {
      setLinks(await saveLorryLinks(changes));
      toast.success(done, {
        action: { label: "Undo", onClick: () => void saveLorryLinks(back).then((next) => { setLinks(next); toast.success("Put back as it was"); }).catch(() => toast.error("Could not undo")) },
      });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not save the link");
    } finally {
      setLinkBusy(false);
    }
  };
  const paired = () => pairedNow(input && valid ? sideBySide(input, { from: "0000-01-01", to: "9999-12-31" }, today) : rows);
  const linkActions = {
    connect: (po: string, invoice: string) => void saveLinks(connectChanges(links, paired(), po, invoice), `${po} linked to ${invoice.toUpperCase()}`),
    disconnect: (po: string, invoice: string) => void saveLinks(disconnectChanges(links, paired(), po, invoice), `${invoice.toUpperCase()} taken off ${po}`),
    reset: (po: string) => void saveLinks({ [po]: null }, `${po}: sale invoice found by number again`),
    acceptAll: () => void saveLinks(connectMany(links, paired(), strong), `${strong.length} strong match${strong.length === 1 ? "" : "es"} linked`),
  };
  const compare = useMemo(() => (showBy ? compareByPeriod(rows, showBy, range) : []), [rows, showBy, range]);

  const options = useMemo(() => {
    const vendors = new Map<string, string>(), customers = new Map<string, string>(), locations = new Set<string>(), treatments = new Set<string>();
    for (const r of base) {
      if (r.purchase) {
        if (r.purchase.vendorId) vendors.set(r.purchase.vendorId, r.purchase.vendor);
        if (r.purchase.location) locations.add(r.purchase.location);
        if (r.purchase.gstTreatment) treatments.add(r.purchase.gstTreatment);
      }
      for (const s of r.sales) {
        if (s.customerId) customers.set(s.customerId, s.customer);
        if (s.location) locations.add(s.location);
        if (s.gstTreatment) treatments.add(s.gstTreatment);
      }
    }
    const byName = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1]);
    return { vendors: [...vendors].sort(byName), customers: [...customers].sort(byName), locations: [...locations].sort(), treatments: [...treatments].sort() };
  }, [base]);
  const keep = (list: string[], value: string) => (value && !list.includes(value) ? [...list, value] : list);

  const view: SideView = { fields, layout, filters: f, showBy, period: periodOfScreen(pick.mode, valid ? presetOf(range, today) : "", range) };
  const changeTemplates = async (change: (store: SideTemplateStore) => SideTemplateStore | { problem: string }, done: string) => {
    const next = await changeSideTemplates(change);
    if ("problem" in next) { toast.error(next.problem); return next.problem; }
    setTemplates(next);
    toast.success(done);
    return "";
  };
  const templateActions: TemplateActions = {
    save: async (input) => {
      const by = await adminName();
      return changeTemplates((store) => {
        const saved = saveSideTemplate(store, { ...input, view, by }, new Date().toISOString(), newId());
        return "problem" in saved ? saved : saved.store;
      }, input.id ? `Template "${input.name.trim()}" updated to what is on screen` : `Template "${input.name.trim()}" saved`);
    },
    rename: (id, name) => changeTemplates((store) => renameSideTemplate(store, id, name, new Date().toISOString()), `Renamed to "${name.trim()}"`),
    remove: (t) => changeTemplates((store) => deleteSideTemplate(store, t.id), `Template "${t.name}" deleted`),
    makeDefault: (id) => changeTemplates((store) => setDefaultSideTemplate(store, id),
      id ? "This page will open with that template" : "This page will open with the usual fields"),
  };
  const active = (Object.keys(NO_FILTERS) as (keyof Filters)[]).filter((k) => f[k] !== NO_FILTERS[k]).length;
  const chosen = chosenFields(fields);
  const slug = `${range.from}-to-${range.to}`;
  const download = () => {
    if (!rows.length) { toast.error("Nothing in this period with these filters"); return; }
    const { headers, rows: cells } = sideCsv(rows, fields);
    downloadCSV(`sales-purchase-${slug}.csv`, headers, cells);
  };
  const downloadCompare = () => {
    if (!compare.length) return;
    const headers = ["Period", "From", "To", "Purchase orders", "Purchases with GST", "Sale invoices", "Sales with GST", "Difference (sales − purchases)", "Running difference"];
    const cells: (string | number)[][] = compare.map((g) => [g.label, g.from, g.to, g.sums.pCount, g.sums.purchases, g.sums.sCount, g.sums.sales, g.difference, g.running]);
    cells.push(["Total", compare[0]?.from ?? "", compare.at(-1)?.to ?? "", t.purchases.count, t.purchases.withGst, t.sales.count, t.sales.withGst, t.difference, t.difference]);
    downloadCSV(`sales-purchase-by-${showBy}-${slug}.csv`, headers, cells);
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Sales & purchase side by side"
      subtitle="Any day or dates: each stock's purchase order next to its sale invoice, with the fields and filters you choose">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`Zoho copy could not be read (${failed}).`}</p>}
      <SyncBar live={live} text={syncedText(state?.lastRunAt ?? "", state?.lastRunBy ?? "", "Purchase orders", 30)} problem={state?.lastError} syncing={syncing}
        onSync={() => void sync(false)} onFull={() => void sync(true)} />

      <TemplateBar store={templates} view={view} failed={templatesFailed} mode={templateMode} setMode={setTemplateMode} actions={templateActions}
        onApply={(t) => { applyTemplate(t); toast.success(`Template "${t.name}" applied`); }}
        onUsual={() => { saveFields(DEFAULT_SIDE_FIELDS); saveLayout("pairs"); }} />

      <PeriodPicker pick={pick}>
        {/* On a phone: the search and one Filters button; the rest opens under them. */}
        <div className={cn("grid grid-cols-2 gap-2 lg:grid-cols-4 [&_select]:w-full", !filtersOpen && "max-sm:[&>*:not([data-phone-keep])]:hidden")} data-side-filters="">
          <select aria-label="Location" value={f.location} onChange={(e) => set("location", e.target.value)} className={inputCls}>
            <option value="">All locations</option>
            {keep(options.locations, f.location).map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <select aria-label="Vendor" value={f.vendor} onChange={(e) => set("vendor", e.target.value)} className={inputCls} data-side-filter="vendor">
            <option value="">All vendors</option>
            {options.vendors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            {f.vendor && !options.vendors.some(([id]) => id === f.vendor) && <option value={f.vendor}>{f.vendor}</option>}
          </select>
          <select aria-label="Customer" value={f.customer} onChange={(e) => set("customer", e.target.value)} className={inputCls} data-side-filter="customer">
            <option value="">All customers</option>
            {options.customers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            {f.customer && !options.customers.some(([id]) => id === f.customer) && <option value={f.customer}>{f.customer}</option>}
          </select>
          <select aria-label="Lines" value={f.match} onChange={(e) => set("match", e.target.value as MatchKind)} className={inputCls} data-side-filter="match">
            <option value="">All lines</option>
            <option value="pairs">Bought and sold (both sides)</option>
            <option value="bought">Bought, not sold yet</option>
            <option value="sold">Sold without a purchase order</option>
          </select>
          <select aria-label="Payment" value={f.pay} onChange={(e) => set("pay", e.target.value as PayState)} className={inputCls} data-side-filter="pay">
            <option value="">Paid and unpaid</option>
            <option value="paid">Paid in full</option>
            <option value="part">Part paid</option>
            <option value="unpaid">Not paid</option>
          </select>
          <select aria-label="Profit and payment" value={f.result} onChange={(e) => set("result", e.target.value as ResultKind)} className={inputCls} data-side-filter="result">
            <option value="">Profit, loss and payment: all</option>
            {RESULT_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          <select aria-label="GST treatment" value={f.treatment} onChange={(e) => set("treatment", e.target.value)} className={inputCls}>
            <option value="">Any GST treatment</option>
            {keep(options.treatments, f.treatment).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <div className="flex items-center gap-1.5">
            <input value={f.min} onChange={(e) => set("min", e.target.value)} inputMode="decimal" placeholder="₹ from" aria-label="Amount from" className={cn(inputCls, "w-full")} data-side-filter="min" />
            <span className="text-xs text-slate">–</span>
            <input value={f.max} onChange={(e) => set("max", e.target.value)} inputMode="decimal" placeholder="₹ to" aria-label="Amount to" className={cn(inputCls, "w-full")} data-side-filter="max" />
          </div>
          <input value={f.item} onChange={(e) => set("item", e.target.value)} placeholder="Item (sugar, rice …)" aria-label="Item" className={inputCls} data-side-filter="item" />
          <div className="relative col-span-2 max-sm:order-first" data-phone-keep="">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
            <input value={f.search} onChange={(e) => set("search", e.target.value)} placeholder="Stock no., serial no., PO, invoice, SO, vendor, customer, mobile, GSTIN, UTR"
              aria-label="Search both sides" className={cn(inputCls, "w-full pl-8")} data-side-filter="search" />
          </div>
          <button type="button" className={cn(btnGhost, "order-first justify-center sm:hidden", !active && "col-span-2")} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}
            data-phone-keep="" data-side-filters-open="">
            <SlidersHorizontal className="h-4 w-4" />{active ? `Filters (${active})` : "Filters"}<ChevronDown className={cn("h-4 w-4 transition-transform", filtersOpen && "rotate-180")} />
          </button>
          <label className="flex items-center gap-2 text-xs font-semibold text-charcoal max-sm:col-span-2">
            <input type="checkbox" checked={f.returns} onChange={(e) => set("returns", e.target.checked)} className="h-4 w-4 accent-navy" data-side-filter="returns" />
            Count sales returns (credit notes)
          </label>
          <button type="button" className={cn(btnGhost, "justify-center", active ? "max-sm:order-first" : "max-sm:hidden")} disabled={!active} onClick={() => setF(NO_FILTERS)} data-side-reset="" data-phone-keep="">
            <RotateCcw className="h-4 w-4" />{active ? `Clear ${active} filter${active === 1 ? "" : "s"}` : "No filters"}
          </button>
        </div>
        <ShowBySwitch value={showBy} onChange={setShowBy} />
      </PeriodPicker>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard onClick={() => scrollToSection("side-rows")} label="Purchases" value={inr(t.purchases.withGst)} icon={ShoppingCart} highlight
          description={`${t.purchases.count} purchase order${t.purchases.count === 1 ? "" : "s"} · GST ${inr(t.purchases.gst)} · TDS ${inr(t.purchases.tds)}`} />
        <StatCard onClick={() => scrollToSection("side-rows")} label="Sales" value={inr(t.sales.withGst)} icon={IndianRupee}
          description={`${t.sales.count} invoice${t.sales.count === 1 ? "" : "s"}${t.sales.returns ? ` · ${t.sales.returns} return${t.sales.returns === 1 ? "" : "s"}` : ""} · GST ${inr(t.sales.gst)}`} />
        <StatCard onClick={() => scrollToSection("side-compare")} label="Difference (sales − purchases)" value={inr(t.difference)} icon={ArrowLeftRight}
          description={`GST collected − GST paid ${inr(t.gstDifference)}`} />
        <StatCard onClick={() => scrollToSection("side-rows")} label="Lines" value={String(t.lines)} icon={Truck}
          description={`${t.pairs} bought & sold · ${t.boughtOnly} not sold yet · ${t.soldOnly} sold without PO`} />
        <div className="col-span-2 lg:col-span-1" data-side-pnl="">
          <StatCard onClick={() => { set("result", t.pnl.net < 0 ? "loss" : "profit"); scrollToSection("side-rows"); }} label="Profit / loss (stocks bought)" value={inr(t.pnl.net)} icon={Scale}
            description={`${t.pnl.profitCount} profit ${inr(t.pnl.profit)} · ${t.pnl.lossCount} loss ${inr(t.pnl.loss)} · ${t.pnl.tot} T.O.T${t.pnl.moneyDue ? ` · ${t.pnl.moneyDue} money due` : ""}${t.pnl.late ? ` · ${t.pnl.late} late` : ""}`} />
        </div>
      </div>

      {showBy && (
        <Panel id="side-compare" title={`Purchases and sales by ${showBy}`}
          action={<button type="button" className={btnGhost} onClick={downloadCompare} data-download-totals=""><Download className="h-4 w-4" />Download totals</button>}>
          <div className="overflow-x-auto" data-side-compare="">
            <table className="w-full text-sm">
              <thead className="bg-ivory">
                <tr>
                  <th className={th}>Period</th><th className={thR}>POs</th><th className={thR}>Purchases</th><th className={thR}>Invoices</th><th className={thR}>Sales</th>
                  <th className={thR}>Difference</th><th className={thR}>Running</th>
                </tr>
              </thead>
              <tbody>
                {compare.map((g) => (
                  <tr key={g.key} className={cn("cursor-pointer border-t border-border hover:bg-ivory", g.sums.pCount + g.sums.sCount === 0 && "text-slate")}
                    onClick={() => pick.showDates(g.from, g.to)} title="Open this period" data-compare-row={g.from}>
                    <td className={cn(td, "font-semibold text-navy underline-offset-2 hover:underline")}>{g.label}</td>
                    <td className={tdR}>{g.sums.pCount}</td><td className={tdR}>{inr(g.sums.purchases)}</td>
                    <td className={tdR}>{g.sums.sCount}</td><td className={tdR}>{inr(g.sums.sales)}</td>
                    <td className={cn(tdR, g.difference < 0 ? "text-danger" : g.difference > 0 ? "text-emerald-700" : "")}>{inr(g.difference)}</td>
                    <td className={tdR}>{inr(g.running)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
                  <td className={td}>Total</td>
                  <td className={tdR}>{t.purchases.count}</td><td className={tdR}>{inr(t.purchases.withGst)}</td>
                  <td className={tdR}>{t.sales.count}</td><td className={tdR}>{inr(t.sales.withGst)}</td>
                  <td className={tdR}>{inr(t.difference)}</td><td className={tdR}>{inr(t.difference)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Panel id="side-rows" title={`Side by side${pos ? ` (${rows.length} line${rows.length === 1 ? "" : "s"})` : ""}`}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex max-w-full overflow-x-auto rounded-md border border-border scrollbar-none max-sm:[&>*]:shrink-0" role="group" aria-label="Layout">
              {([["pairs", "One line per stock", Columns2], ["lists", "Two lists", Rows3], ["link", "Link PO ↔ invoice", Link2]] as const).map(([key, label, Icon]) => (
                <button key={key} type="button" aria-pressed={layout === key} onClick={() => saveLayout(key)} data-side-layout={key}
                  className={cn("inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold first:rounded-l-md last:rounded-r-md",
                    layout === key ? "bg-navy text-white" : "bg-card text-navy hover:bg-ivory")}>
                  <Icon className="h-3.5 w-3.5" />{label}
                </button>
              ))}
            </div>
            <button type="button" className={btnGhost} onClick={() => setChoosing((v) => !v)} aria-expanded={choosing} data-side-fields-open="">
              <SlidersHorizontal className="h-4 w-4" />{`Fields (${chosen.length})`}
            </button>
            <button type="button" className={btnGhost} onClick={download} data-download-register=""><Download className="h-4 w-4" />Download</button>
          </div>
        }>
        {choosing && <FieldChooser fields={fields} onChange={saveFields} onClose={() => setChoosing(false)}
          onSaveTemplate={() => { setChoosing(false); setTemplateMode("new"); scrollToSection("side-templates"); }} />}
        <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[11px] text-slate" data-side-legend="">
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-sky-200" />Purchase (left)</span>
          <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-200" />Sale (right)</span>
          <span className="max-sm:hidden">Each stock is in the period of its PO date, with its sale (a sale with no PO: its invoice date). Faded = the other half does not match the filters: shown for reference, not in the totals.</span>
        </p>
        {pos === null ? <p className="px-3 py-6 text-sm text-slate">Loading…</p> : rows.length === 0 ? (
          <p className="px-3 py-6 text-sm text-slate">{active ? "Nothing in this period matches these filters." : "No purchase orders or sale invoices in this period."}</p>
        ) : layout === "link" ? (
          // Every line, so any PO can be linked to any invoice of the period.
          <LinkBoard rows={rows} links={links} suggestions={suggestions} strong={strong} busy={linkBusy}
            onConnect={linkActions.connect} onDisconnect={linkActions.disconnect} onReset={linkActions.reset} onAcceptAll={linkActions.acceptAll} />
        ) : layout === "pairs" ? (
          <>
            <PairsTable rows={paged.rows} fields={chosen} totals={t} pages={paged.pages} />
            <TotalsNote totals={t} fields={chosen} />
            {paged.pager}
          </>
        ) : (
          <TwoLists rows={rows} fields={chosen} totals={t} />
        )}
      </Panel>
    </PanelLayout>
  );
}

/** Which fields each side shows (and the file has), saved on this computer. */
function FieldChooser({ fields, onChange, onClose, onSaveTemplate }: { fields: string[]; onChange: (next: string[]) => void; onClose: () => void; onSaveTemplate: () => void }) {
  const on = new Set(fields);
  const flip = (key: string) => onChange(on.has(key) ? fields.filter((k) => k !== key) : [...fields, key]);
  const groups: { side: SideField["side"]; title: string }[] = [
    { side: "purchase", title: "Purchase side" }, { side: "sale", title: "Sale side" }, { side: "line", title: "Stock no., payment dates, profit and loss" },
  ];
  return (
    <div className="mb-3 rounded-lg border border-border bg-ivory/60 p-3" data-side-fields="">
      <div className="grid gap-3 md:grid-cols-3">
        {groups.map((g) => (
          <fieldset key={g.side} className={cn("rounded-md border border-border p-2", sideTone[g.side])}>
            <legend className="px-1 text-xs font-bold">{g.title}</legend>
            <div className="grid gap-1">
              {SIDE_FIELDS.filter((x) => x.side === g.side).map((x) => (
                <label key={x.key} className="flex items-center gap-2 text-xs text-charcoal">
                  <input type="checkbox" checked={on.has(x.key)} onChange={() => flip(x.key)} className="h-3.5 w-3.5 accent-navy" data-side-field={x.key} />
                  {x.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} onClick={() => onChange(DEFAULT_SIDE_FIELDS)}><ListChecks className="h-4 w-4" />Usual fields</button>
        <button type="button" className={btnGhost} onClick={() => onChange(SIDE_FIELDS.map((x) => x.key))}>Every field</button>
        <button type="button" className={cn(btnGhost, "border-gold/60 bg-amber-50")} onClick={onSaveTemplate} data-side-fields-save-template="">
          <BookmarkPlus className="h-4 w-4 text-gold" />Save as template
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>Done</button>
      </div>
    </div>
  );
}

/**
 * The total under a money column: the purchase and sale columns add up their counted sides; the line's own columns
 * (difference, profit or loss) add up the column itself, each lorry's result as shown (client, 14 Dec 2026: "last
 * column final result without minus to those two").
 */
function fieldTotal(key: string, t: ReturnType<typeof sideTotals>): number | null {
  const map: Record<string, number> = {
    p_without: t.purchases.withoutGst, p_gst: t.purchases.gst, p_tds: t.purchases.tds, p_with: t.purchases.withGst, p_paid: t.purchases.paid,
    s_without: t.sales.withoutGst, s_gst: t.sales.gst, s_with: t.sales.withGst, s_tds: t.sales.tds, s_balance: t.sales.balance,
    difference: t.columns.difference, profit: t.columns.profit, delay_cost: t.columns.delayCost,
    ...(t.columns.profitWithoutGst !== null ? { profit_wo: t.columns.profitWithoutGst } : {}),
  };
  return key in map ? map[key]! : null;
}
/** Where "sale total − purchase total" goes: under the result column (profit or difference), else the last money column. */
function minusKeyOf(fields: SideField[]) {
  return fields.find((x) => x.key === "profit")?.key ?? fields.find((x) => x.key === "difference")?.key ?? fields.filter((x) => x.money).at(-1)?.key;
}
const MINUS_TITLE = "Sale total − purchase total";

/** Why "sale total − purchase total" is not the column's own total, when it is not. */
function TotalsNote({ totals: t, fields }: { totals: ReturnType<typeof sideTotals>; fields: SideField[] }) {
  const key = minusKeyOf(fields);
  const column = key === "profit" ? t.columns.profit : key === "difference" ? t.columns.difference : null;
  const label = fields.find((x) => x.key === key)?.label ?? "";
  if (column === null || Math.abs(t.difference - column) < 0.5) return null;
  const g = t.gap;
  const parts = [
    g.notSold ? `${g.notSold} ${g.notSold === 1 ? "stock" : "stocks"} not sold yet (purchase ${inr(g.notSoldAmount)})` : "",
    g.noPo ? `${g.noPo} ${g.noPo === 1 ? "sale or return" : "sales or returns"} with no purchase order (${inr(g.noPoAmount)})` : "",
    Math.abs(g.other) >= 0.5 ? `halves left out by the filters (${inr(g.other)})` : "",
  ].filter(Boolean);
  return (
    <p className="mt-2 px-1 text-[11px] text-slate" data-side-totals-note="">
      {`${MINUS_TITLE} ${inr(t.difference)} = the Sale with GST total less the Purchase with GST total. The ${label} total ${inr(column)} adds up each stock bought and sold. They differ by ${inr(t.difference - column)}: ${parts.join("; ")}.`}
    </p>
  );
}

function headerGroups(fields: SideField[]) {
  const out: { side: SideField["side"]; span: number }[] = [];
  for (const x of fields) {
    const last = out.at(-1);
    if (last && last.side === x.side) last.span += 1; else out.push({ side: x.side, span: 1 });
  }
  return out;
}

function PairsTable({ rows, fields, totals, pages }: { rows: SideRow[]; fields: SideField[]; totals: ReturnType<typeof sideTotals>; pages: number }) {
  const minusKey = minusKeyOf(fields);
  const firstOf = (side: SideField["side"]) => fields.find((x) => x.side === side)?.key;
  const firstPurchase = firstOf("purchase"), firstSale = firstOf("sale");
  const pinKey = pinKeyOf(fields);
  return (
    <ThinScroll data-side-by-side="">
      <table className="w-full text-sm">
        <thead>
          <tr>
            {headerGroups(fields).map((g, i) => (
              <th key={i} colSpan={g.span} className={cn(cTh, "border-b border-white text-center", sideTone[g.side], i === 0 && g.side === "line" && cn(pin, "bg-ivory"))}>
                {g.side === "line" && i > 0 ? LINE_TITLE : sideTitle[g.side]}
              </th>
            ))}
          </tr>
          <tr className="bg-ivory">
            {fields.map((x) => <th key={x.key} className={cn(x.money ? cThR : cTh, x.side !== "line" && sideTone[x.side], x.key === pinKey && cn(pin, "bg-ivory"))}>{x.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-border align-top" data-side-row={r.lorry || r.sales[0]?.number || r.key} data-counted={countedText(r)}>
              {fields.map((x) => {
                const faded = (x.side === "purchase" && purchaseFaded(r)) || (x.side === "sale" && saleFaded(r));
                const missing = (x.side === "purchase" && !r.purchase) || (x.side === "sale" && !r.sales.length);
                const text = shown(x, r);
                return (
                  <td key={x.key} className={cn(x.money ? cTdR : cTd, faded && "opacity-45", x.key === pinKey && cn(pin, "bg-card font-bold text-navy"),
                    COLOURED.has(x.key) && money(x.value(r)), x.key === "result" && resultTone(text), x.key === "stock" && !r.stockNo && "font-normal text-slate")}
                    title={faded ? "Does not match the filters (location, payment, amount, GST, item): shown for reference, not in the totals"
                      : x.key === "stock" && !r.stockNo ? (r.purchase ? "No batch on the Batches page for this stock yet, so its serial no. is shown" : "No purchase order") : undefined}>
                    {missing ? (x.key === firstPurchase ? <span className="italic text-slate">No purchase order</span> : x.key === firstSale ? <span className="italic text-slate">Not sold yet</span> : "")
                      : x.key === "s_number" ? <SaleNumbers r={r} /> : marked(x, r, text)}
                    {faded && (x.key === firstPurchase || x.key === firstSale) && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate-700 not-italic">filtered out</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-navy bg-ivory font-bold text-navy" data-side-total="">
            {fields.map((x, i) => {
              const total = x.money ? fieldTotal(x.key, totals) : null;
              return (
                <td key={x.key} className={cn(x.money ? cTdR : cTd, i === 0 && x.key === pinKey && cn(pin, "bg-ivory"), x.key !== "p_with" && x.key !== "s_with" && COLOURED.has(x.key) && money(total))}
                  title={i === 0 && pages > 1 ? "All the lines of the period, every page" : undefined}>
                  {i === 0 ? <span className={pinLabel}>{pages > 1 ? "Total (in period, all pages)" : "Total (in period)"}</span> : total === null ? "" : inr(total)}
                </td>
              );
            })}
          </tr>
          {minusKey && (
            <tr className="bg-ivory text-navy" data-side-minus="">
              {fields.map((x, i) => (
                <td key={x.key} className={cn(x.money ? cTdR : cTd, "border-t border-border py-1.5", i === 0 && x.key === pinKey && cn(pin, "bg-ivory"),
                  x.key === minusKey && cn("font-bold", money(totals.difference)))}>
                  {i === 0 ? <span className={cn(pinLabel, "text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate sm:text-[11px]")}>{MINUS_TITLE}</span>
                    : x.key === minusKey ? <span title={`Sale with GST total ${inr(totals.sales.withGst)} − purchase with GST total ${inr(totals.purchases.withGst)}`}>{inr(totals.difference)}</span> : ""}
                </td>
              ))}
            </tr>
          )}
        </tfoot>
      </table>
    </ThinScroll>
  );
}

/** A line's invoice numbers; a sales return is marked, and one dated outside the period is faded on its own. */
function SaleNumbers({ r }: { r: SideRow }) {
  return (
    <>
      {r.sales.map((s, i) => (
        <span key={s.id} className={cn(!s.counted && r.sales.some((x) => x.counted) && "opacity-45")}>
          {i > 0 && " + "}{s.number}{s.kind === "credit_note" && <span className="ml-1 text-[10px] font-semibold text-danger">return</span>}
        </span>
      ))}
    </>
  );
}

/** Line fields that belong with the purchase (left list); every other line field goes with the sale (right list). */
const BUY_LINE = new Set(["lorry", "start"]);
type ListRow = SideRow & { lineHere: boolean };

/**
 * The two lists next to each other: purchases of the period on the left, sales on the right; each with its own pages.
 * The lorry's own fields (due, end, days late, delay cost, result, profit or loss) sit on its sale line (the first,
 * when it has two invoices), and "sale total − purchase total" under both lists (client, 14 Dec 2026: "ok with
 * representation now but lost those data columns").
 */
function TwoLists({ rows, fields, totals }: { rows: SideRow[]; fields: SideField[]; totals: ReturnType<typeof sideTotals> }) {
  const pinKey = pinKeyOf(fields);
  const purchaseFields = fields.filter((x) => x.side === "purchase" || x.key === pinKey || (x.side === "line" && BUY_LINE.has(x.key)));
  const saleFields = fields.filter((x) => x.side === "sale" || x.key === pinKey || (x.side === "line" && !BUY_LINE.has(x.key)));
  const buys = useMemo<ListRow[]>(() => rows.filter((r) => r.purchase?.counted).map((r) => ({ ...r, lineHere: true })), [rows]);
  const sells = useMemo<ListRow[]>(() => rows.flatMap((r) => r.sales.filter((s) => s.counted)
    .map((s, k) => ({ ...r, key: `${r.key}:${s.id}`, sales: [s], lineHere: k === 0 }))), [rows]);
  return (
    <>
      <div className="grid gap-3 xl:grid-cols-2" data-side-lists="">
        <SideList title="Purchases" side="purchase" items={buys} cols={purchaseFields} pinKey={pinKey} />
        <SideList title="Sales" side="sale" items={sells} cols={saleFields} pinKey={pinKey} totals={totals} />
      </div>
      <MinusBar totals={totals} />
      <TotalsNote totals={totals} fields={fields} />
    </>
  );
}

/** Under the two lists: sale total − purchase total, the lorries' profit or loss, and what the late days cost. */
function MinusBar({ totals: t }: { totals: ReturnType<typeof sideTotals> }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-navy/25 bg-ivory px-3 py-2.5 text-sm text-slate-900" data-side-lists-minus="">
      <span className="text-[11px] font-bold uppercase tracking-wide text-slate">{MINUS_TITLE}</span>
      <span className="tabular-nums">{`${inr(t.sales.withGst)} − ${inr(t.purchases.withGst)} =`}</span>
      <Marker tone={t.difference < 0 ? "red" : "green"} className="text-base font-bold tabular-nums">{inr(t.difference)}</Marker>
      <span className="hidden text-slate sm:inline">|</span>
      <span className="font-semibold">Profit / loss of the stocks</span>
      <Marker tone={t.columns.profit < 0 ? "red" : "green"} className="font-bold tabular-nums" title="Each stock bought and sold, added up">{inr(t.columns.profit)}</Marker>
      {t.columns.delayCost > 0 && (
        <>
          <span className="hidden text-slate sm:inline">|</span>
          <span className="font-semibold">Delay cost</span>
          <Marker tone="red" className="font-bold tabular-nums text-red-900" title="Profit a day × days late, added up">{inr(t.columns.delayCost)}</Marker>
          <span className="text-xs text-slate">{`${t.pnl.late} paid late`}</span>
        </>
      )}
    </div>
  );
}

function SideList({ title, side, items, cols, pinKey, totals }: {
  title: string; side: "purchase" | "sale"; items: ListRow[]; cols: SideField[]; pinKey: string | undefined; totals?: ReturnType<typeof sideTotals>;
}) {
  const paged = usePaged(items, `side-by-side-${side}s`, 100);
  // A lorry's own amounts count once, on its first sale line.
  const sum = (x: SideField) => Math.round(items.reduce((a, r) => a + (x.side === "line" && !r.lineHere ? 0 : Number(x.value(r)) || 0), 0) * 100) / 100;
  const minusKey = side === "sale" && totals ? minusKeyOf(cols) : undefined;
  return (
    <div className="min-w-0 rounded-lg border border-border" data-side-list={side}>
      <p className={cn("rounded-t-lg px-3 py-2 text-xs font-bold", sideTone[side])}>{`${title} (${items.length})`}</p>
      {items.length === 0 ? <p className="px-3 py-4 text-sm text-slate">None in this period.</p> : (
        <>
          <ThinScroll>
            <table className="w-full text-sm">
              <thead className="bg-ivory"><tr>{cols.map((x) => <th key={x.key} className={cn(x.money ? cThR : cTh, x.key === pinKey && cn(pin, "bg-ivory"))}>{x.label}</th>)}</tr></thead>
              <tbody>
                {paged.rows.map((r) => (
                  <tr key={r.key} className="border-t border-border align-top" data-side-list-row={r.lorry || r.sales[0]?.number || r.key}>
                    {cols.map((x) => {
                      const here = x.side !== "line" || x.key === pinKey || r.lineHere;
                      const text = here ? shown(x, r) : "";
                      const noStock = x.key === "stock" && !r.stockNo;
                      return (
                        <td key={x.key} className={cn(x.money ? cTdR : cTd, x.key === pinKey && cn(pin, "bg-card font-bold text-navy"), noStock && "font-normal text-slate",
                          here && x.key === "result" && resultTone(text))}
                          title={noStock && r.purchase ? "No batch on the Batches page for this stock yet, so its serial no. is shown" : !here ? "Shown on the stock's first invoice" : undefined}>
                          {here ? marked(x, r, text) : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy" data-side-list-total={side}>
                  {cols.map((x, i) => <td key={x.key} className={cn(x.money ? cTdR : cTd, i === 0 && x.key === pinKey && cn(pin, "bg-ivory"),
                    COLOURED.has(x.key) && money(sum(x)))}>{i === 0 ? "Total" : x.money ? inr(sum(x)) : ""}</td>)}
                </tr>
                {minusKey && totals && (
                  <tr className="bg-ivory text-navy" data-side-minus="">
                    {cols.map((x, i) => (
                      <td key={x.key} className={cn(x.money ? cTdR : cTd, "border-t border-border py-1.5", i === 0 && x.key === pinKey && cn(pin, "bg-ivory"),
                        x.key === minusKey && cn("font-bold", money(totals.difference)))}>
                        {i === 0 ? <span className={cn(pinLabel, "text-[10px] font-semibold uppercase leading-tight tracking-wide text-slate sm:text-[11px]")}>{MINUS_TITLE}</span>
                          : x.key === minusKey ? <span title={`Sale with GST total ${inr(totals.sales.withGst)} − purchase with GST total ${inr(totals.purchases.withGst)}`}>{inr(totals.difference)}</span> : ""}
                      </td>
                    ))}
                  </tr>
                )}
              </tfoot>
            </table>
          </ThinScroll>
          <div className="px-2 pb-2">{paged.pager}</div>
        </>
      )}
    </div>
  );
}

type TemplateInput = { id?: string; name: string; keepsView: boolean; makeDefault: boolean };
type TemplateActions = {
  save: (input: TemplateInput) => Promise<string>;
  rename: (id: string, name: string) => Promise<string>;
  remove: (t: SideTemplate) => Promise<string>;
  makeDefault: (id: string) => Promise<string>;
};

/**
 * The Templates bar: the built-in "Usual fields", then each saved template as a button (★ = the default the page opens
 * with; filled = what is on screen now); Save as template; Manage (use, make default, update, rename, delete).
 */
function TemplateBar({ store, view, failed, mode, setMode, actions, onApply, onUsual }: {
  store: SideTemplateStore; view: SideView; failed: boolean; mode: "" | "new" | "manage"; setMode: (next: "" | "new" | "manage") => void;
  actions: TemplateActions; onApply: (t: SideTemplate) => void; onUsual: () => void;
}) {
  const usualOn = view.layout === "pairs" && chosenFields(view.fields).map((x) => x.key).join() === DEFAULT_SIDE_FIELDS.join();
  const pill = (on: boolean) => cn("inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
    on ? "border-navy bg-navy text-white shadow-sm" : "border-border bg-card text-navy hover:border-gold hover:bg-amber-50");
  return (
    <section id="side-templates" className="mb-3 overflow-hidden rounded-xl border border-gold/40 bg-gradient-to-r from-amber-50 via-card to-emerald-50/70 shadow-card"
      data-side-templates="">
      <div className="flex items-center gap-2 overflow-x-auto px-3 py-2.5 scrollbar-none sm:flex-wrap sm:overflow-visible max-sm:[&>*]:shrink-0">
        <span className="mr-1 inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-navy">
          <Bookmark className="h-4 w-4 text-gold" />Templates
        </span>
        <button type="button" className={pill(usualOn)} aria-pressed={usualOn} onClick={onUsual} title="The built-in set of fields" data-side-template="Usual fields"
          data-default={store.defaultId ? undefined : ""}>
          {!store.defaultId && <Star className="h-3.5 w-3.5 shrink-0 fill-gold text-gold" aria-label="Default" />}
          Usual fields
        </button>
        {store.templates.map((t) => {
          const on = templateIsOn(t, view);
          const isDefault = store.defaultId === t.id;
          return (
            <button key={t.id} type="button" className={pill(on)} aria-pressed={on} onClick={() => onApply(t)} title={templateSummary(t)} data-side-template={t.name}
              data-default={isDefault ? "" : undefined}>
              {isDefault && <Star className="h-3.5 w-3.5 shrink-0 fill-gold text-gold" aria-label="Default" />}
              <span className="truncate">{t.name}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setMode(mode === "new" ? "" : "new")} aria-expanded={mode === "new"} data-side-template-new=""
          className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-gold px-3 py-1.5 text-xs font-semibold text-midnight hover:bg-amber-100">
          <BookmarkPlus className="h-3.5 w-3.5 text-gold" />Save as template
        </button>
        {store.templates.length > 0 && (
          <button type="button" onClick={() => setMode(mode === "manage" ? "" : "manage")} aria-expanded={mode === "manage"} data-side-template-manage=""
            className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-card">
            <Settings2 className="h-3.5 w-3.5" />Manage
          </button>
        )}
      </div>
      {failed && <p className="border-t border-gold/30 px-3 py-1.5 text-[11px] text-amber-900">Saved templates could not be read; the usual fields are shown. Reload to try again.</p>}
      {mode === "new" && <NewTemplate view={view} store={store} onSave={actions.save} onClose={() => setMode("")} />}
      {mode === "manage" && <ManageTemplates store={store} view={view} actions={actions} onApply={onApply} />}
    </section>
  );
}

function NewTemplate({ view, store, onSave, onClose }: { view: SideView; store: SideTemplateStore; onSave: TemplateActions["save"]; onClose: () => void }) {
  const [name, setName] = useState("");
  const [keepsView, setKeepsView] = useState(true);
  const [makeDefault, setMakeDefault] = useState(store.templates.length === 0);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const fieldCount = chosenFields(view.fields).length;
  const submit = async () => {
    setBusy(true);
    const result = await onSave({ name, keepsView, makeDefault });
    setBusy(false);
    if (result) { setProblem(result); return; }
    onClose();
  };
  return (
    <form className="grid gap-3 border-t border-gold/30 bg-card/80 px-3 py-3 md:grid-cols-[1fr_auto]" data-side-template-form=""
      onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="grid gap-2">
        <label className="grid gap-1 text-xs font-semibold text-charcoal">
          Template name
          <input autoFocus value={name} maxLength={MAX_TEMPLATE_NAME} onChange={(e) => { setName(e.target.value); setProblem(""); }}
            placeholder="e.g. Daily stock check, Month end for CA" className={cn(inputCls, "w-full max-w-md")} data-side-template-name="" />
        </label>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          <label className="flex items-center gap-2 text-xs text-charcoal">
            <input type="checkbox" checked={keepsView} onChange={(e) => setKeepsView(e.target.checked)} className="h-4 w-4 accent-navy" data-side-template-keeps="" />
            Also keep the period, filters and totals
          </label>
          <label className="flex items-center gap-2 text-xs text-charcoal">
            <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="h-4 w-4 accent-navy" data-side-template-default="" />
            <Star className="h-3.5 w-3.5 fill-gold text-gold" />Open this page with it (default)
          </label>
        </div>
        <p className="text-[11px] text-slate">
          {`Keeps ${fieldCount} field${fieldCount === 1 ? "" : "s"} and the ${view.layout === "lists" ? "two lists" : "one line per stock"} layout${keepsView ? ", the period (a quick pick such as Today stays relative), the filters and the totals" : ""}. Every admin sees it.`}
        </p>
        {problem && <p role="alert" className="text-xs font-semibold text-danger" data-side-template-problem="">{problem}</p>}
      </div>
      <div className="flex items-end gap-2">
        <button type="submit" className={btnPrimary} disabled={busy} data-side-template-save=""><Check className="h-4 w-4" />{busy ? "Saving…" : "Save template"}</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function ManageTemplates({ store, view, actions, onApply }: { store: SideTemplateStore; view: SideView; actions: TemplateActions; onApply: (t: SideTemplate) => void }) {
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState("");
  const [problem, setProblem] = useState("");
  const small = "inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-semibold text-navy hover:border-gold disabled:opacity-50";
  const run = async (task: Promise<string>) => setProblem(await task);
  return (
    <div className="border-t border-gold/30 bg-card/85" data-side-template-list="">
      <div className="flex items-center justify-between px-3 py-2 text-[11px] text-slate">
        <span>{`${store.templates.length} saved · ★ opens the page · every admin sees these`}</span>
        <button type="button" className={small} onClick={() => void run(actions.makeDefault(""))} disabled={!store.defaultId} data-side-template-usual-default="">
          <Star className="h-3 w-3" />Open with the usual fields
        </button>
      </div>
      {problem && <p role="alert" className="px-3 pb-2 text-xs font-semibold text-danger">{problem}</p>}
      <ul className="divide-y divide-border border-t border-border">
        {store.templates.map((t) => {
          const isDefault = store.defaultId === t.id;
          const on = templateIsOn(t, view);
          return (
            <li key={t.id} className={cn("flex flex-wrap items-center gap-2 px-3 py-2", on && "bg-sky-50/60")} data-side-template-row={t.name}>
              <div className="min-w-0 flex-1">
                {editing === t.id ? (
                  <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => {
                    e.preventDefault();
                    void actions.rename(t.id, draft).then((p) => { setProblem(p); if (!p) setEditing(""); });
                  }}>
                    <input autoFocus value={draft} maxLength={MAX_TEMPLATE_NAME} onChange={(e) => setDraft(e.target.value)} aria-label="New name"
                      className={cn(inputCls, "h-8 w-64 max-w-full")} data-side-template-rename-input="" />
                    <button type="submit" className={small} data-side-template-rename-save=""><Check className="h-3 w-3" />Save name</button>
                    <button type="button" className={small} onClick={() => setEditing("")}><X className="h-3 w-3" />Cancel</button>
                  </form>
                ) : (
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-navy">
                    {isDefault && <Star className="h-3.5 w-3.5 fill-gold text-gold" />}
                    <span className="truncate">{t.name}</span>
                    {isDefault && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Default</span>}
                    {on && <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-800">On screen</span>}
                  </p>
                )}
                <p className="text-[11px] text-slate">{`${templateSummary(t)}${t.updatedAt ? ` · saved ${savedAt(t.updatedAt)}` : ""}${t.by ? ` by ${t.by}` : ""}`}</p>
              </div>
              {editing !== t.id && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" className={small} onClick={() => onApply(t)} data-side-template-use=""><Check className="h-3 w-3" />Use</button>
                  <button type="button" className={cn(small, isDefault && "border-gold bg-amber-50")} onClick={() => void run(actions.makeDefault(isDefault ? "" : t.id))}
                    data-side-template-make-default="" title={isDefault ? "Stop opening the page with it" : "Open the page with it"}>
                    <Star className={cn("h-3 w-3", isDefault && "fill-gold text-gold")} />{isDefault ? "Default" : "Make default"}
                  </button>
                  <button type="button" className={small} disabled={on} title="Save what is on screen now into this template"
                    onClick={() => void run(actions.save({ id: t.id, name: t.name, keepsView: t.keepsView, makeDefault: isDefault }))} data-side-template-update="">
                    <RefreshCcw className="h-3 w-3" />Update to screen
                  </button>
                  <button type="button" className={small} onClick={() => { setEditing(t.id); setDraft(t.name); setConfirming(""); }} data-side-template-rename="">
                    <Pencil className="h-3 w-3" />Rename
                  </button>
                  {confirming === t.id ? (
                    <>
                      <button type="button" className={cn(small, "border-danger text-danger")} onClick={() => { setConfirming(""); void run(actions.remove(t)); }}
                        data-side-template-delete-yes=""><Trash2 className="h-3 w-3" />Delete it</button>
                      <button type="button" className={small} onClick={() => setConfirming("")}>Keep</button>
                    </>
                  ) : (
                    <button type="button" className={cn(small, "hover:border-danger hover:text-danger")} onClick={() => setConfirming(t.id)} data-side-template-delete="">
                      <Trash2 className="h-3 w-3" />Delete
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
