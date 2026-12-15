import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Boxes } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/preorder";
import { STOCK_STATE_KEYS, STOCK_STATE_TEXT, isStockStateKey, stockTitle, type OrderStock, type StockStateKey, type StockStateSet, type StockTone } from "@/lib/order-stock-state";
import { saveOrderStockState, useOrderStockLog } from "@/hooks/use-order-stock-states";

/*
 * Admin › Orders › Stock (client, 15 Dec 2026): each order's stock state as a chip, and head office's control to set it
 * (Auto, Available stock, Arrived · bill pending, Pre-order, Arrival delayed, On hold, Stock short) — on one order in the
 * list, for every order listed, or with a date and note on the order's own page.
 */

const TONE: Record<StockTone, string> = {
  green: "border-emerald-300 bg-emerald-100 text-emerald-900",
  amber: "border-amber-300 bg-amber-100 text-amber-900",
  red: "border-red-300 bg-red-100 text-red-900",
  slate: "border-slate-300 bg-slate-100 text-slate-700",
};

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
};

export function StockChip({ stock, set, className }: { stock: OrderStock; set?: StockStateSet | null | undefined; className?: string }) {
  return (
    <span title={stockTitle(stock, set, when)} data-order-stock={stock.key} data-stock-manual={stock.manual ? "" : undefined}
      className={cn("inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-tight", TONE[stock.tone], className)}>
      <span className="min-w-0">{stock.label}</span>
      {stock.manual && <span className="shrink-0 rounded bg-white/70 px-1 text-[9px] font-bold uppercase tracking-wide">Set</span>}
    </span>
  );
}

const AUTO = "auto";
const OPTIONS: { value: StockStateKey | typeof AUTO; label: string }[] = [
  { value: AUTO, label: "Auto" },
  ...STOCK_STATE_KEYS.map((key) => ({ value: key, label: STOCK_STATE_TEXT[key].name })),
];

/** One order in the list: pick a state, saved at once. */
export function StockStateSelect({ orderKey, orderNo, set, actor }: { orderKey: string | undefined; orderNo: string; set: StockStateSet | null | undefined; actor: string }) {
  const [saving, setSaving] = useState(false);
  return (
    <Select value={set?.state ?? AUTO} disabled={!orderKey || saving}
      onValueChange={async (value) => {
        if (!orderKey || !(value === AUTO || isStockStateKey(value))) return;
        setSaving(true);
        const done = await saveOrderStockState([orderKey], value, { actor });
        setSaving(false);
        if (done.ok) toast.success(`${orderNo}: ${value === AUTO ? "stock state back to Auto" : STOCK_STATE_TEXT[value].name}`);
        else toast.error(`Could not set the stock state: ${done.error}`);
      }}>
      <SelectTrigger className="h-8 w-40 text-xs" aria-label={`Stock state of ${orderNo}`} data-stock-select={orderNo}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/** Every order listed (after the filters) at once, after a yes. */
export function StockStateBulk({ orderKeys, actor }: { orderKeys: string[]; actor: string }) {
  const [value, setValue] = useState<string>("");
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const count = orderKeys.length;
  const name = value === AUTO ? "Auto" : isStockStateKey(value) ? STOCK_STATE_TEXT[value].name : "";
  const apply = async () => {
    if (!(value === AUTO || isStockStateKey(value))) return;
    setSaving(true);
    const done = await saveOrderStockState(orderKeys, value, { actor });
    setSaving(false);
    setAsking(false);
    if (done.ok) { toast.success(`${done.count} order${done.count === 1 ? "" : "s"} set to ${name}`); setValue(""); }
    else toast.error(`Could not set the stock state: ${done.error}`);
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-ivory/60 px-3 py-2 text-xs text-navy" data-stock-bulk="">
      <Boxes className="h-4 w-4 text-gold" aria-hidden />
      <span className="font-semibold">{`Stock state of the ${count} order${count === 1 ? "" : "s"} listed`}</span>
      <Select value={value} onValueChange={(v) => { setValue(v); setAsking(false); }} disabled={!count || count > 500}>
        <SelectTrigger className="h-8 w-48 text-xs" aria-label="Stock state for the orders listed" data-stock-bulk-select="">
          <SelectValue placeholder="Choose a state" />
        </SelectTrigger>
        <SelectContent>
          {OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {!asking
        ? <Button size="sm" variant="outline" disabled={!name || !count || count > 500} onClick={() => setAsking(true)} data-stock-bulk-apply="">Set for these orders</Button>
        : (
          <span className="flex flex-wrap items-center gap-2" data-stock-bulk-confirm="">
            <span className="font-semibold text-danger">{`Set ${count} order${count === 1 ? "" : "s"} to ${name}?`}</span>
            <Button size="sm" disabled={saving} onClick={() => void apply()} data-stock-bulk-yes="">{saving ? "Saving…" : "Yes, set"}</Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setAsking(false)}>No</Button>
          </span>
        )}
      {count > 500 && <span className="text-slate">Narrow the list to 500 orders or fewer first.</span>}
    </div>
  );
}

/** The order's own page: the state with a date and a note, and its history. */
export function OrderStockPanel({ orderKey, orderNo, stock, set, actor }: { orderKey: string | undefined; orderNo: string; stock: OrderStock; set: StockStateSet | null | undefined; actor: string }) {
  const [state, setState] = useState<string>(set?.state ?? AUTO);
  const [date, setDate] = useState(set?.expectedOn ?? "");
  const [note, setNote] = useState(set?.note ?? "");
  const [saving, setSaving] = useState(false);
  // The saved state arrives after the page: the form follows it (and any later change).
  useEffect(() => { setState(set?.state ?? AUTO); setDate(set?.expectedOn ?? ""); setNote(set?.note ?? ""); }, [set?.state, set?.expectedOn, set?.note, set?.setAt]);
  const log = useOrderStockLog(orderKey);
  const dated = state === "preorder" || state === "delayed";
  const save = async () => {
    if (!orderKey || !(state === AUTO || isStockStateKey(state))) return;
    setSaving(true);
    const done = await saveOrderStockState([orderKey], state, { expectedOn: dated ? date || null : null, note, actor });
    setSaving(false);
    if (done.ok) toast.success(`${orderNo}: ${state === AUTO ? "stock state back to Auto" : STOCK_STATE_TEXT[state].name}`);
    else toast.error(`Could not set the stock state: ${done.error}`);
  };
  return (
    <div className="grid gap-3" data-order-stock-panel="">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate">Now</span>
        <StockChip stock={stock} set={set} className="text-xs" />
        {!stock.manual && <span className="text-xs text-slate">Auto: from the purchase lots this order's lines hold</span>}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-semibold text-navy">
          <span>Stock state</span>
          <Select value={state} onValueChange={setState} disabled={!orderKey}>
            <SelectTrigger className="h-9 w-52 text-sm" aria-label="Stock state" data-stock-panel-select=""><SelectValue /></SelectTrigger>
            <SelectContent>{OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        </label>
        {dated && (
          <label className="grid gap-1 text-xs font-semibold text-navy">
            <span>{state === "delayed" ? "Was due on" : "Arriving by"}</span>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9 w-40" data-stock-panel-date="" />
          </label>
        )}
        <label className="grid min-w-[12rem] flex-1 gap-1 text-xs font-semibold text-navy">
          <span>Note (head office only)</span>
          <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Lorry unloaded at Challakere, bill coming" className="h-9" data-stock-panel-note="" />
        </label>
        <Button size="sm" className="h-9" disabled={!orderKey || saving} onClick={() => void save()} data-stock-panel-save="">{saving ? "Saving…" : "Save"}</Button>
      </div>
      <p className="text-xs text-slate">{state === AUTO || !isStockStateKey(state) ? "Auto: a line that holds units of a purchase whose bill is not in Zoho yet shows Pre-order; otherwise Available stock." : `${STOCK_STATE_TEXT[state].hint}. The customer and the godown partner see Available stock for Available stock and Arrived; stock in Zoho still changes only when the purchase bill is entered.`}</p>
      {log.length > 0 && (
        <div className="rounded-md border border-border" data-stock-log="">
          <p className="border-b border-border bg-ivory/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate">History</p>
          <ul className="divide-y divide-border text-xs">
            {log.map((row, i) => (
              <li key={`${row.set_at}-${i}`} className="flex flex-wrap gap-x-2 px-3 py-1.5">
                <span className="font-semibold text-navy">{isStockStateKey(row.state) ? STOCK_STATE_TEXT[row.state].name : "Auto"}</span>
                {row.expected_on && <span>{`· ${dayLabel(row.expected_on)}`}</span>}
                <span className="text-slate">{`· ${row.set_by_name || "Head office"} · ${when(row.set_at)}`}</span>
                {row.note && <span className="w-full text-slate">{row.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
