import { useCallback, useEffect, useState } from "react";
import { Copy, ExternalLink, Eye, Link2, MessageCircle, RefreshCw, Send, Square } from "lucide-react";
import { toast } from "sonner";
import { DELAY_PATH, delayMessage, delayNoticeSlug, delaySnapshot, lorryProduct, snapshotIsOld, whatsappLink, whatsappNumber } from "@/lib/delay-notice";
import {
  customerPhone, loadDelayNotice, loadDelayNoticeOpens, markDelayNoticeSent, saveDelayNotice, setDelayNoticeActive, type DelayNotice, type DelayNoticeOpen,
} from "@/lib/delay-notice-data";
import type { LorryRow } from "@/lib/registers";
import { cn } from "@/lib/utils";

/*
 * Lorry ledger › an opened lorry paid late › "Delay link" (client, 14 Dec 2026: "on that respective record we need option
 * to generate a link to send for that distributor mentioning this delay and our loss … we will send that link to that
 * person in WhatsApp"). Make the link once; Send on WhatsApp opens WhatsApp with the message and the link ready (to the
 * customer's Zoho mobile when there is one), and the person taps send there. Copy, open, update the page, stop or start
 * the link, and see how often it was sent and opened.
 */

const btn = "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold disabled:opacity-50";
const istTime = (iso: string) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
};
const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

export function DelayNoticePanel({ r }: { r: LorryRow }) {
  const [notice, setNotice] = useState<DelayNotice | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [showWorking, setShowWorking] = useState(true);
  const [note, setNote] = useState("");
  const [opens, setOpens] = useState<DelayNoticeOpen[] | null>(null);

  const eligible = r.invoices.length > 0 && (r.daysLate ?? 0) > 0;
  const reload = useCallback(async () => {
    if (!eligible) return;
    try { setNotice(await loadDelayNotice(r.poId)); } catch (e) { setNotice(null); toast.error(e instanceof Error ? e.message : "Could not read the delay link"); }
  }, [r.poId, eligible]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { if (notice) { setShowWorking(notice.snapshot.showWorking); setNote(notice.note); } }, [notice?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const url = notice ? `${window.location.origin}${DELAY_PATH}/${notice.slug}` : "";
  const run = async (what: () => Promise<DelayNotice>, done: string) => {
    setBusy(true);
    try { setNotice(await what()); setOpens(null); toast.success(done); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  };
  const save = (fresh: boolean) => run(() => saveDelayNotice({
    poId: r.poId, poNumber: r.poNumber, slug: notice?.slug ?? delayNoticeSlug(r), invoiceNumbers: r.invoices.map((i) => i.number),
    customerId: r.invoices[0]?.customerId ?? "", customerName: r.customer, product: lorryProduct(r), invoiceDate: r.invoices[0]?.date ?? "",
    snapshot: delaySnapshot(r, { showWorking, today: todayIst(), madeAt: new Date().toISOString() }), note: note.trim(),
  }), fresh ? "Delay link made" : "Page updated: the link stays the same");

  const send = async () => {
    if (!notice) return;
    // Open the window first (a browser lets a tap open one), then fill in the address once the number is read.
    const win = window.open("", "_blank");
    let number = "";
    try { number = whatsappNumber(await customerPhone(notice.customerId)); } catch { /* no number: WhatsApp asks whom to send it to */ }
    const link = whatsappLink(number, delayMessage(notice.snapshot, url));
    if (win) win.location.href = link; else window.location.href = link;
    try { setNotice(await markDelayNoticeSent(notice)); } catch { /* the count is a help, not a must */ }
    toast.success(number ? "WhatsApp opened with the message for the customer's number: tap send there" : "WhatsApp opened with the message: choose the customer and tap send");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast.success("Link copied"); } catch { toast.error("Could not copy: select the link and copy it"); }
  };
  const showOpens = async () => {
    if (!notice) return;
    try { setOpens(await loadDelayNoticeOpens(notice)); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not read the opens"); }
  };

  if (!eligible) return null;
  if (notice === undefined) return <p className="text-xs text-slate" data-delay-admin="loading">Reading the delay link…</p>;
  const old = notice ? snapshotIsOld(notice.snapshot, r) : false;

  return (
    <section className="rounded-md border border-sky-200 bg-sky-50/60 p-3" data-delay-admin={notice ? (notice.active ? "on" : "stopped") : "none"}>
      <h4 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-sky-900"><Link2 className="h-3.5 w-3.5" />Delay link for the customer</h4>
      {!notice ? (
        <div className="space-y-2">
          <p className="text-xs text-slate-800">
            A page for {r.customer} with this invoice, the dates, the days late and the loss from the delay. It never expires, opens on any phone
            without signing in, and each open is counted. It never shows the vendor, the purchase price or our TDS.
          </p>
          <Options showWorking={showWorking} setShowWorking={setShowWorking} note={note} setNote={setNote} />
          <button type="button" className={cn(btn, "border-sky-700 bg-sky-700 text-white hover:bg-sky-800")} disabled={busy} onClick={() => void save(true)} data-delay-make>
            <Link2 className="h-3.5 w-3.5" />Make delay link
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <code className={cn("min-w-0 max-w-full truncate rounded border bg-white px-2 py-1 text-xs", !notice.active && "text-slate line-through")} data-delay-url title={url}>{url}</code>
            {!notice.active && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-700">Stopped</span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={cn(btn, "border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700")} disabled={busy || !notice.active} onClick={() => void send()} data-delay-send>
              <MessageCircle className="h-3.5 w-3.5" />Send on WhatsApp
            </button>
            <button type="button" className={cn(btn, "bg-white hover:bg-slate-50")} onClick={() => void copy()} data-delay-copy><Copy className="h-3.5 w-3.5" />Copy link</button>
            <a className={cn(btn, "bg-white hover:bg-slate-50")} href={url} target="_blank" rel="noreferrer" data-delay-open><ExternalLink className="h-3.5 w-3.5" />Open page</a>
            <button type="button" className={cn(btn, old ? "border-amber-500 bg-amber-100 text-amber-900" : "bg-white hover:bg-slate-50")} disabled={busy} onClick={() => void save(false)} data-delay-update>
              <RefreshCw className="h-3.5 w-3.5" />Update page
            </button>
            <button type="button" className={cn(btn, "bg-white hover:bg-slate-50")} disabled={busy} onClick={() => void run(() => setDelayNoticeActive(notice, !notice.active), notice.active ? "Link stopped: the page now says it was withdrawn" : "Link on again")} data-delay-toggle>
              {notice.active ? <><Square className="h-3.5 w-3.5" />Stop link</> : <><Send className="h-3.5 w-3.5" />Start link again</>}
            </button>
          </div>
          {old && <p className="text-xs font-semibold text-amber-800" data-delay-old>The ledger has changed since this page was made. Update page to show the latest (the link stays the same).</p>}
          <Options showWorking={showWorking} setShowWorking={setShowWorking} note={note} setNote={setNote} />
          <p className="text-xs text-slate-800" data-delay-stats>
            {`Made ${istTime(notice.createdAt)} by ${notice.createdByName} · page of ${istTime(notice.snapshot.madeAt)} · sent ${notice.sentCount} ${notice.sentCount === 1 ? "time" : "times"}${notice.lastSentAt ? ` (last ${istTime(notice.lastSentAt)})` : ""} · opened ${notice.openCount} ${notice.openCount === 1 ? "time" : "times"}${notice.lastOpenedAt ? ` (last ${istTime(notice.lastOpenedAt)})` : ""}`}
            {notice.openCount > 0 && <button type="button" className="ml-2 inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline" onClick={() => void showOpens()} data-delay-opens-show><Eye className="h-3 w-3" />Who opened</button>}
          </p>
          {opens && (
            <ul className="space-y-0.5 text-xs text-slate-800" data-delay-opens>
              {opens.map((o, k) => <li key={`${o.openedAt}-${k}`}>{`${istTime(o.openedAt)} · ${o.device || "phone"}`}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Options({ showWorking, setShowWorking, note, setNote }: { showWorking: boolean; setShowWorking: (v: boolean) => void; note: string; setNote: (v: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
      <label className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
        <input type="checkbox" checked={showWorking} onChange={(e) => setShowWorking(e.target.checked)} data-delay-working-choice />
        Show how the loss is worked out (earning a day × days late)
      </label>
      <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Note for the customer (optional)" aria-label="Note for the customer"
        className="h-8 min-w-[14rem] flex-1 rounded-md border bg-white px-2" data-delay-note-input />
    </div>
  );
}
