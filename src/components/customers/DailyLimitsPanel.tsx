import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CalendarClock, Trash2 } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Input } from "@/components/ui/input";
import type { Person } from "@/components/customers/OrderControls";
import { dailyLimitProblem, limitText, listDailyLimits, onDailyLimitsChanged, removeDailyLimit, setDailyLimit, type DailyLimit } from "@/lib/daily-limits";
import { useApp } from "@/lib/store";

/*
 * Daily order limits for admins (owner Sandesh, 7 Dec 2026: "Give option to admin to set maximum orders per day, per item
 * wise, option for selected customers and all customers"). One item (orders a day with it, units a day, or both) or all
 * items (orders a day); for all customers or the customers ticked in the list above. The database refuses the checkout
 * that would go over, and the shopper's cart says so first.
 */
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const ALL_ITEMS = "*";

export function DailyLimitsPanel({ chosen, people }: { chosen: Person[]; people: Map<string, Person> }) {
  const { products } = useApp();
  const [limits, setLimits] = useState<DailyLimit[] | null>(null);
  const [failed, setFailed] = useState("");
  const load = useCallback(async () => {
    try { setLimits(await listDailyLimits()); setFailed(""); } catch (error) { setFailed(error instanceof Error ? error.message : String(error)); }
  }, []);
  useEffect(() => { void load(); return onDailyLimitsChanged(() => void load()); }, [load]);

  const items = useMemo(() => [...products].sort((a, b) => a.name.localeCompare(b.name)), [products]);
  const [search, setSearch] = useState("");
  const [item, setItem] = useState(ALL_ITEMS);
  const [orders, setOrders] = useState("");
  const [qty, setQty] = useState("");
  const [forChosen, setForChosen] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const shown = search.trim() ? items.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase())) : items;
  const productId = item === ALL_ITEMS ? null : item;
  const problem = dailyLimitProblem({ productId, maxOrders: orders, maxQty: qty, chosen: chosen.length, forChosen });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problem || saving) return;
    setSaving(true);
    try {
      await setDailyLimit({
        productId, maxOrders: orders.trim() ? Number(orders) : null, maxQty: qty.trim() ? Number(qty) : null,
        customerIds: forChosen ? chosen.map((person) => person.id) : [], note,
      });
      toast.success("Daily limit saved", { description: forChosen ? `For ${chosen.length} chosen customer${chosen.length === 1 ? "" : "s"}` : "For all customers" });
      setOrders(""); setQty(""); setNote(""); setTried(false);
    } catch (error) {
      toast.error("Could not save the limit", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (limit: DailyLimit) => {
    try {
      await removeDailyLimit(limit.id);
      toast.success("Limit removed");
    } catch (error) {
      toast.error("Could not remove the limit", { description: error instanceof Error ? error.message : String(error) });
    }
  };
  const whoText = (limit: DailyLimit) => {
    if (limit.allCustomers) return "All customers";
    const names = limit.customerIds.map((id) => people.get(id)?.name || "Customer");
    return `${names.length} chosen: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
  };

  return (
    <Panel title="Daily order limits" className="mt-6">
      <p className="mb-3 text-sm text-slate">
        The most a customer may order in a day: for one item (orders a day with it, units a day, or both), or for all items (orders a day).
        For all customers, or only the customers ticked in the list above. A customer's own limit wins over the one for everybody.
        India days; checkouts not paid in time and cancelled orders do not count; admins are never held up.
      </p>
      <form onSubmit={(event) => void save(event)} className="rounded-lg border border-border bg-white p-4" aria-label="New daily limit">
        <p className="flex items-center gap-1.5 text-sm font-bold text-navy"><CalendarClock className="h-4 w-4 text-gold" aria-hidden /> New daily limit</p>
        <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <label className="block text-xs font-semibold text-navy" htmlFor="daily-limit-item">Item</label>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items" className="mt-1 h-9" aria-label="Search items" />
            <select id="daily-limit-item" value={item} onChange={(e) => setItem(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-border bg-white px-2 text-sm">
              <option value={ALL_ITEMS}>All items together (orders a day)</option>
              {shown.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select>
          </div>
          <label className="block text-xs font-semibold text-navy">
            Orders a day
            <Input type="number" inputMode="numeric" min={1} max={100} value={orders} onChange={(e) => setOrders(e.target.value)} placeholder="e.g. 2" className="mt-1 h-9" disabled={saving} />
          </label>
          <label className="block text-xs font-semibold text-navy">
            Units a day {productId ? "" : "(one item only)"}
            <Input type="number" inputMode="decimal" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="e.g. 10" className="mt-1 h-9" disabled={saving || !productId} />
          </label>
        </div>
        <fieldset className="mt-3 flex flex-wrap gap-4 text-sm">
          <legend className="sr-only">Who</legend>
          <label className="flex items-center gap-2"><input type="radio" name="daily-limit-who" checked={!forChosen} onChange={() => setForChosen(false)} /> All customers</label>
          <label className="flex items-center gap-2"><input type="radio" name="daily-limit-who" checked={forChosen} onChange={() => setForChosen(true)} />
            {chosen.length ? `The ${chosen.length} ticked customer${chosen.length === 1 ? "" : "s"}` : "Ticked customers (tick them in the list above)"}</label>
        </fieldset>
        <label className="mt-3 block text-xs font-semibold text-navy">
          Note (only admins see it)
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. short supply this week" className="mt-1 h-9" disabled={saving} />
        </label>
        {tried && problem && <p role="alert" className="mt-2 text-xs font-semibold text-danger">{problem}</p>}
        <button type="submit" disabled={saving} className="mt-3 h-9 rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-midnight disabled:opacity-50">
          {saving ? "Saving…" : "Save limit"}
        </button>
        <p className="mt-2 text-[11px] text-slate">Saving a limit for all customers on an item replaces the old one. Ticked customers who already had their own limit on this item get the new one.</p>
      </form>

      {failed && <p role="alert" className="mt-3 text-sm text-danger">{failed}</p>}
      {limits && limits.length === 0 && <p className="mt-3 text-sm text-slate">No daily limits yet.</p>}
      {limits && limits.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm" aria-label="Daily limits">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-slate">
                <th className="py-2 pr-3">Item</th><th className="py-2 pr-3">Limit</th><th className="py-2 pr-3">For</th><th className="py-2 pr-3">Note</th><th className="py-2 pr-3">Set by</th><th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {limits.map((limit) => (
                <tr key={limit.id} className="border-b border-border/60 align-top">
                  <td className="py-2 pr-3 font-semibold text-navy">{limit.productId ? limit.productName || limit.productId : "All items together"}</td>
                  <td className="py-2 pr-3">{limitText(limit)}</td>
                  <td className="py-2 pr-3">{whoText(limit)}</td>
                  <td className="py-2 pr-3 text-slate">{limit.note || "–"}</td>
                  <td className="py-2 pr-3 text-xs text-slate">{`${limit.byName || "Admin"}, ${when(limit.updatedAt)}`}</td>
                  <td className="py-2 text-right">
                    <button type="button" onClick={() => void remove(limit)} className="inline-flex items-center gap-1 rounded-md border border-red-300 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
