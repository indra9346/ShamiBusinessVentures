import { useEffect, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Ban, CheckCircle2, PauseCircle, PlayCircle, Timer } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_BURST_LIMIT, NO_PAUSE, ORDER_CONTROL_LABEL, allowOrdering, blockActive, burstLimitProblem, indiaDate, indiaToday, listOrderBlocks,
  listOrderControlLog, onOrderControlsChanged, orderingStatus, pausedText, readOrderBurstLimit, readOrderPause, restrictOrdering,
  restrictProblem, setOrderBurstLimit, setOrderPause, untilEndOfDay,
  type OrderBlock, type OrderBurstLimit, type OrderControlLogRow, type OrderPause,
} from "@/lib/order-controls";
import { cn } from "@/lib/utils";

/*
 * Who may order, for admins (owner Sandesh, 5 Dec 2026: "Need option to restrict orders customer wise and separate and
 * in restrict in one go option"): restrict or allow one customer or many ticked at once, pause the whole store, set the
 * cap on quick repeat orders ("one guy placed 6 orders in 3 mins"), and see who did what and when. The database refuses
 * the orders; this is where admins set it.
 */

export type Person = { id: string; name: string };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The restrictions, the log, the store's pause and the order limit, read again whenever an admin changes them. */
export function useOrderControls() {
  const [blocks, setBlocks] = useState<OrderBlock[]>([]);
  const [log, setLog] = useState<OrderControlLogRow[]>([]);
  const [pause, setPause] = useState<OrderPause>(NO_PAUSE);
  const [burst, setBurst] = useState<OrderBurstLimit>(DEFAULT_BURST_LIMIT);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void Promise.allSettled([listOrderBlocks(), listOrderControlLog(), readOrderPause(), readOrderBurstLimit()]).then(([b, l, p, r]) => {
      if (!live) return;
      if (b.status === "fulfilled") { setBlocks(b.value); setProblem(null); } else setProblem(b.reason instanceof Error ? b.reason.message : String(b.reason));
      if (l.status === "fulfilled") setLog(l.value);
      if (p.status === "fulfilled") setPause(p.value);
      if (r.status === "fulfilled") setBurst(r.value);
    });
    read();
    const stop = onOrderControlsChanged(read);
    return () => { live = false; stop(); };
  }, []);
  const byUser = new Map(blocks.map((block) => [block.userId, block]));
  return { blocks, byUser, log, pause, burst, problem };
}

/** Restrict ordering for one or many customers: reason (admins only) and an optional last day. */
export function RestrictOrderingDialog({ people, byName, onClose, onDone }: { people: Person[]; byName: string; onClose: () => void; onDone?: () => void }) {
  const [reason, setReason] = useState("");
  const [untilDay, setUntilDay] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const many = people.length > 1;
  const until = untilEndOfDay(untilDay);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = restrictProblem({ count: people.length, reason, untilDay }, Date.now());
    if (wrong) { setProblem(wrong); return; }
    setSaving(true); setProblem(null);
    try {
      const done = await restrictOrdering(people, reason, until || null, byName);
      toast.success(`Ordering restricted for ${done} customer${done === 1 ? "" : "s"}`);
      onDone?.();
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-md">
        <form onSubmit={save} noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-navy"><Ban className="h-5 w-5 text-danger" aria-hidden /> Restrict ordering</DialogTitle>
            <DialogDescription className="text-left">
              {`${many ? `${people.length} customers` : people[0]?.name ?? "This customer"} will not be able to place orders. They can still sign in and look around. Their orders already placed are not changed.`}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-semibold text-navy">
              Reason (for admins only)
              <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Payment of last order pending" className="mt-1 h-10" autoFocus />
            </label>
            <label className="block text-xs font-semibold text-navy">
              Last day (optional)
              <Input type="date" value={untilDay} min={indiaToday(Date.now())} onChange={(e) => setUntilDay(e.target.value)} className="mt-1 h-10 w-48" />
              <span className="mt-1 block font-normal text-slate">{until ? `They can order again from the day after ${indiaDate(until)}.` : "Empty: until an admin allows them again."}</span>
            </label>
            <p className="rounded-md bg-ivory px-3 py-2 text-xs text-charcoal">
              <span className="block font-semibold text-navy">The customer sees:</span>
              <span className="block">{`Ordering is on hold for your account${until ? ` until ${indiaDate(until)}` : ""}. You can still look around. Please call Grain Bazar to place an order.`}</span>
            </p>
            {problem && <p role="alert" className="text-xs font-semibold text-danger">{problem}</p>}
          </div>
          <DialogFooter className="mt-4 gap-2">
            <button type="button" onClick={onClose} className="h-10 rounded-md border border-border px-4 text-sm font-semibold text-navy hover:border-gold">Cancel</button>
            <button type="submit" disabled={saving} className="h-10 rounded-md bg-danger px-4 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60">
              {saving ? "Saving…" : many ? `Restrict ${people.length} customers` : "Restrict ordering"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Allow one or many again, after a confirmation. Returns false when the admin cancels. */
export async function allowAgain(people: Person[], byName: string) {
  if (!people.length) return false;
  const what = people.length === 1 ? people[0]?.name ?? "this customer" : `${people.length} customers`;
  if (!window.confirm(`Allow ${what} to place orders again?`)) return false;
  try {
    const done = await allowOrdering(people, "", byName);
    toast.success(done ? `Ordering allowed again for ${done} customer${done === 1 ? "" : "s"}` : "None of them was restricted");
    return true;
  } catch (error) {
    toast.error("Could not allow ordering", { description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** The ordering badge in a customer row. */
export function OrderingBadge({ block }: { block: OrderBlock | undefined }) {
  const status = orderingStatus(block, Date.now());
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold", status.restricted ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-800")}>
      {status.restricted ? <Ban className="h-3 w-3" aria-hidden /> : <CheckCircle2 className="h-3 w-3" aria-hidden />}
      {status.label}
    </span>
  );
}

/** The store's pause switch: every new order stops (admins can still place orders). */
export function StorePauseCard({ pause, byName }: { pause: OrderPause; byName: string }) {
  const [message, setMessage] = useState(pause.message);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setMessage(pause.message); }, [pause.message]);

  const flip = async (paused: boolean) => {
    if (paused && !window.confirm("Pause ALL new orders in the store? Customers will see the message and can still look around.")) return;
    setSaving(true);
    try {
      await setOrderPause(paused, message, byName);
      toast.success(paused ? "All new orders are paused" : "Orders are open again");
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn("rounded-lg border p-4", pause.paused ? "border-red-300 bg-red-50" : "border-border bg-white")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-bold text-navy">
            {pause.paused ? <PauseCircle className="h-4 w-4 text-danger" aria-hidden /> : <PlayCircle className="h-4 w-4 text-emerald-700" aria-hidden />}
            {pause.paused ? "All new orders are paused" : "Orders are open"}
          </p>
          <p className="mt-1 text-xs text-slate">
            {pause.paused
              ? `Since ${pause.since ? when(pause.since) : "now"}${pause.byName ? ` by ${pause.byName}` : ""}. Only admins can place orders.`
              : "Pause every new order in the store at once (for example on a stock-count day). Customers can still look around."}
          </p>
        </div>
        <Switch checked={pause.paused} disabled={saving} onCheckedChange={(on) => void flip(on)} aria-label="Pause all new orders" />
      </div>
      <label className="mt-3 block text-xs font-semibold text-navy">
        Message for customers
        <Input value={message} onChange={(e) => setMessage(e.target.value)} maxLength={200} placeholder="e.g. Back on Monday after the stock count." className="mt-1 h-9" disabled={saving} />
      </label>
      <p className="mt-1 text-[11px] text-slate">{`They see: ${pausedText(message)}`}</p>
      {pause.paused && message.trim() !== pause.message && (
        <button type="button" disabled={saving} onClick={() => void flip(true)} className="mt-2 text-xs font-semibold text-navy underline hover:text-gold">Save the new message</button>
      )}
    </div>
  );
}

/** The cap on quick repeat orders: at most so many orders per customer in so many minutes (0: off). */
export function OrderLimitCard({ limit, byName }: { limit: OrderBurstLimit; byName: string }) {
  const [orders, setOrders] = useState(String(limit.orders));
  const [minutes, setMinutes] = useState(String(limit.minutes));
  const [saving, setSaving] = useState(false);
  useEffect(() => { setOrders(String(limit.orders)); setMinutes(String(limit.minutes)); }, [limit.orders, limit.minutes]);
  const next = { orders: Number(orders), minutes: Number(minutes) };
  const problem = !orders.trim() || !minutes.trim() ? "Fill in both numbers" : burstLimitProblem(next.orders, next.minutes);
  const edited = next.orders !== limit.orders || next.minutes !== limit.minutes;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (problem || !edited) return;
    setSaving(true);
    try {
      await setOrderBurstLimit(next.orders, next.minutes, byName);
      toast.success(next.orders === 0 ? "The order limit is off" : "Order limit saved");
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  };

  const status = limit.orders === 0
    ? "Off: no limit on how fast a customer places orders."
    : limit.orders === 1
      ? `On: a customer can place 1 order in ${limit.minutes} minutes; the next one waits.`
      : `On: a customer can place ${limit.orders} orders in ${limit.minutes} minutes; the next one waits.`;
  return (
    <form onSubmit={(event) => void save(event)} className="rounded-lg border border-border bg-white p-4">
      <p className="flex items-center gap-1.5 text-sm font-bold text-navy"><Timer className="h-4 w-4 text-gold" aria-hidden /> Quick repeat orders</p>
      <p className="mt-1 text-xs text-slate">{status}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block text-xs font-semibold text-navy">
          Orders (0 = off)
          <Input type="number" inputMode="numeric" min={0} max={20} value={orders} onChange={(e) => setOrders(e.target.value)} className="mt-1 h-9 w-24" disabled={saving} />
        </label>
        <label className="block text-xs font-semibold text-navy">
          In minutes
          <Input type="number" inputMode="numeric" min={1} max={120} value={minutes} onChange={(e) => setMinutes(e.target.value)} className="mt-1 h-9 w-24" disabled={saving} />
        </label>
        <button type="submit" disabled={saving || !edited || Boolean(problem)} className="h-9 rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-midnight disabled:opacity-50">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {edited && problem && <p role="alert" className="mt-1 text-xs font-semibold text-danger">{problem}</p>}
      <p className="mt-2 text-[11px] text-slate">The customer is told when to try again. Orders made together for different partner points count as one; admins are never held up. Checkout also never allows more than 3 unpaid orders waiting at once.</p>
      {limit.updatedAt && <p className="mt-1 text-[11px] text-slate">{`Changed by ${limit.byName || "Admin"}, ${when(limit.updatedAt)}`}</p>}
    </form>
  );
}

/** Restricted customers (with Allow) and the log of every change, for the Customers page. */
export function OrderControlsPanel({ blocks, log, people, byName }: { blocks: OrderBlock[]; log: OrderControlLogRow[]; people: Map<string, Person>; byName: string }) {
  const now = Date.now();
  const active = blocks.filter((b) => blockActive(b, now));
  const ended = blocks.filter((b) => !blockActive(b, now));
  const nameOf = (id: string) => people.get(id)?.name ?? "Customer";
  return (
    <Panel id="order-controls" title="Restricted customers and log" className="mt-6">
      {active.length === 0 ? (
        <p className="text-sm text-slate">Nobody is restricted. Tick customers in the list above, then Restrict ordering.</p>
      ) : (
        <ul className="divide-y divide-border">
          {active.map((block) => (
            <li key={block.userId} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <Link to="/admin/customers/$id" params={{ id: block.userId }} className="text-sm font-semibold text-navy hover:text-gold">{nameOf(block.userId)}</Link>
                <p className="text-xs text-slate">
                  {block.until ? `Until ${indiaDate(block.until)}` : "No end date"} · {block.reason} · by {block.blockedByName || "Admin"}, {when(block.createdAt)}
                </p>
              </div>
              <button type="button" onClick={() => void allowAgain([{ id: block.userId, name: nameOf(block.userId) }], byName)} className="h-8 rounded-md border border-emerald-600/40 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100">Allow</button>
            </li>
          ))}
        </ul>
      )}
      {ended.length > 0 && (
        <p className="mt-2 text-xs text-slate">
          {ended.length === 1 ? "1 restriction ended on its last day." : `${ended.length} restrictions ended on their last day.`}{" "}
          <button type="button" onClick={() => void allowAgain(ended.map((b) => ({ id: b.userId, name: nameOf(b.userId) })), byName)} className="font-semibold text-navy underline hover:text-gold">Clear them</button>
        </p>
      )}

      <h3 className="mt-5 text-xs font-bold tracking-wide text-navy uppercase">Log</h3>
      {log.length === 0 ? (
        <p className="mt-1 text-sm text-slate">Nothing yet.</p>
      ) : (
        <ul className="mt-1 divide-y divide-border text-sm">
          {log.slice(0, 100).map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
              <span className="min-w-0">
                <span className={cn("font-semibold", row.action === "restricted" || row.action === "paused" ? "text-red-800" : row.action === "limit" ? "text-navy" : "text-emerald-800")}>{ORDER_CONTROL_LABEL[row.action]}</span>
                {row.userId ? <span className="text-navy"> · {row.customerName || nameOf(row.userId)}</span> : null}
                {row.reason ? <span className="text-xs text-slate"> · {row.reason}</span> : null}
                {row.until ? <span className="text-xs text-slate"> · until {indiaDate(row.until)}</span> : null}
              </span>
              <span className="text-xs text-slate">{row.byName || "Admin"} · {when(row.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** One customer's ordering, on their admin page: status, reason, restrict or allow, and their own log. */
export function CustomerOrderingCard({ person, byName }: { person: Person; byName: string }) {
  const { byUser, log } = useOrderControls();
  const [restricting, setRestricting] = useState(false);
  const block = byUser.get(person.id);
  const restricted = Boolean(block && blockActive(block, Date.now()));
  const mine = log.filter((row) => row.userId === person.id).slice(0, 10);
  return (
    <Panel
      title="Ordering"
      className="mt-5"
      action={restricted
        ? <button type="button" onClick={() => void allowAgain([person], byName)} className="h-8 rounded-md border border-emerald-600/40 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100">Allow ordering</button>
        : <button type="button" onClick={() => setRestricting(true)} className="h-8 rounded-md border border-red-300 px-3 text-xs font-bold text-red-800 hover:bg-red-50">Restrict ordering</button>}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <OrderingBadge block={block} />
        {restricted && block && <span className="text-xs text-slate">{block.reason} · by {block.blockedByName || "Admin"}, {when(block.createdAt)}</span>}
      </div>
      {mine.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate">
          {mine.map((row) => (
            <li key={row.id}>
              <span className="font-semibold text-navy">{ORDER_CONTROL_LABEL[row.action]}</span>
              {row.reason ? ` · ${row.reason}` : ""}{row.until ? ` · until ${indiaDate(row.until)}` : ""} · {row.byName || "Admin"}, {when(row.createdAt)}
            </li>
          ))}
        </ul>
      )}
      {restricting && <RestrictOrderingDialog people={[person]} byName={byName} onClose={() => setRestricting(false)} />}
    </Panel>
  );
}
