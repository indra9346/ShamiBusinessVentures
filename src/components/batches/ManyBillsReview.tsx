import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { inrPrecise } from "@/lib/data";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { joinableGroups, joinLines, togetherBlocker } from "@/lib/bill-batches";
import { billChargeDocuments, countedCost } from "@/lib/batch-costs";
import { announceTransfer } from "@/components/batches/BatchTransfers";
import { JoinChoice } from "@/components/batches/JoinChoice";
import type { Bill, Line, Moving } from "@/components/batches/ReceiveFromBill";

export type LoadedBill = { bill: Bill; otherGodown: boolean; movingTo: Moving };
type Row = { billId: string; billNumber: string; vendorName: string; loaded?: LoadedBill; error?: string; state: "loading" | "ready" | "saving" | "done" | "failed"; result?: string };

const waiting = (line: Line) => (line.preorderCandidates ?? []).some((candidate) => candidate.here);
const openLines = (bill: Bill) => bill.lines.filter((line) => !line.blocker).map((line) => ({ ...line, waiting: waiting(line) }));

/**
 * Several ticked bills received in one go (client, 21 Dec 2026: "need option to select multiple bills to make batch"). Each
 * bill still makes its own batches, so its supplier, cost and profit stay its own; one press saves them one after the
 * other. A bill that needs an answer (a pre-order waiting for its goods, a move in Zoho) is opened on its own instead.
 */
export function ManyBillsReview({ branchId, godownName, picked, load, chargeTagged, onBack, onOpenOne, onDone }: {
  branchId: string; godownName: string; picked: { billId: string; billNumber: string; vendorName: string }[];
  load: (billId: string) => Promise<LoadedBill>;
  chargeTagged?: ((billId: string, lineId: string) => number) | undefined;
  onBack: () => void; onOpenOne: (billId: string) => void;
  /** After saving: whether every bill was received (the dialog then closes). */
  onDone: (all: boolean) => Promise<void>;
}) {
  const [rows, setRows] = useState<Row[]>(() => picked.map((bill) => ({ ...bill, state: "loading" })));
  const [joined, setJoined] = useState<Record<string, boolean>>({});
  const [untickedCharges, setUntickedCharges] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const patch = (billId: string, change: Partial<Row>) => setRows((all) => all.map((row) => (row.billId === billId ? { ...row, ...change } : row)));

  // One bill after the other: Zoho limits how many calls the website may make a minute.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      for (const bill of picked) {
        try {
          patch(bill.billId, { loaded: await load(bill.billId), state: "ready" });
        } catch (cause) {
          patch(bill.billId, { error: cause instanceof Error ? cause.message : String(cause), state: "ready" });
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const blockerOf = (row: Row) => row.error ?? (row.loaded ? togetherBlocker({ status: row.loaded.bill.status, lines: openLines(row.loaded.bill).concat(row.loaded.bill.lines.filter((line) => line.blocker).map((line) => ({ ...line, waiting: false }))) }, row.loaded.movingTo) : "");
  const chargesOf = (bill: Bill) => billChargeDocuments(bill).filter((doc) => !(chargeTagged?.(bill.billId, doc.zoho_line_id) ?? 0));
  /** What each batch of the bill holds: a line, or the lines joined. */
  const unitsOf = (bill: Bill) => {
    const lines = openLines(bill);
    const together = joinableGroups(lines).filter((group) => joined[group[0]!.lineId]);
    const followers = new Set(together.flatMap((group) => group.slice(1).map((line) => line.lineId)));
    return lines.filter((line) => !followers.has(line.lineId)).map((line) => together.find((group) => group[0]!.lineId === line.lineId) ?? [line]);
  };
  const ready = rows.filter((row) => row.loaded && !blockerOf(row) && row.state !== "done");
  const loading = rows.some((row) => row.state === "loading");
  const batches = ready.reduce((sum, row) => sum + unitsOf(row.loaded!.bill).length, 0);
  const moves = ready.filter((row) => row.loaded!.otherGodown).length;

  const save = async () => {
    setBusy(true);
    let failed = 0;
    let saved = 0;
    try {
      if (STATIC_DATA_MODE) { toast.success("Preview: batches are not saved"); return; }
      const { createBatchesFromBill } = await import("@/lib/zoho-commerce.functions");
      for (const row of ready) {
        const { bill } = row.loaded!;
        patch(row.billId, { state: "saving", result: "" });
        try {
          const result = await createBatchesFromBill({ data: {
            branchId, billId: bill.billId, costBasis: "ex_gst",
            lines: unitsOf(bill).map((group) => ({ lineId: group[0]!.lineId, joinLineIds: group.slice(1).map((line) => line.lineId) })),
            chargeTags: chargesOf(bill).filter((doc) => !untickedCharges[`${bill.billId}|${doc.zoho_line_id}`]).map((doc) => ({ lineId: doc.zoho_line_id })),
          } });
          if (result.transfer) announceTransfer(result.transfer);
          for (const warning of result.warnings) toast.warning(`${bill.billNumber}: ${warning}`, { duration: 15000 });
          if (result.transfer?.status === "cancelled") { failed += 1; patch(row.billId, { state: "failed", result: "Zoho refused the move, so nothing was changed." }); continue; }
          saved += 1;
          patch(row.billId, { state: "done", result: result.made.length ? result.made.map((made) => made.batch_code).join(", ") : "Waiting for Zoho to move the stock" });
        } catch (cause) {
          failed += 1;
          patch(row.billId, { state: "failed", result: cause instanceof Error ? cause.message : String(cause) });
        }
      }
      const left = rows.length - ready.length - rows.filter((row) => row.state === "done").length;
      if (saved) toast.success(`${saved} bill${saved === 1 ? "" : "s"} received at ${godownName}`);
      if (failed) toast.error(`${failed} bill${failed === 1 ? " was" : "s were"} not received`, { description: "The reason is on the bill. The others are saved." });
      await onDone(!failed && !left);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-3" data-many-bills="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-navy">{`${rows.length} bills to receive at ${godownName}`}</p>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>Change bills</Button>
      </div>
      <p className="text-xs text-slate">Each bill gets its own batch, so supplier, cost and profit stay separate. Batches use the cost without GST. To add dates or notes, open the bill on its own.</p>
      {rows.map((row) => {
        const bill = row.loaded?.bill;
        const problem = blockerOf(row);
        return (
          <div key={row.billId} data-many-bill={row.billNumber} className={`grid min-w-0 gap-2 rounded-lg border p-3 text-xs ${row.state === "done" ? "border-emerald-300 bg-emerald-50" : problem || row.state === "failed" ? "border-amber-300 bg-amber-50" : "border-border bg-white"}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-sm font-bold text-navy">{row.billNumber}</p>
                <p className="truncate text-slate">{row.vendorName}</p>
              </div>
              <div className="text-right">
                {bill && <p className="text-sm font-semibold">{inrPrecise(bill.total)}</p>}
                {(row.state === "loading" || row.state === "saving") && <p className="flex items-center gap-1 text-slate"><Loader2 className="h-3 w-3 animate-spin" />{row.state === "loading" ? "Reading from Zoho…" : "Saving…"}</p>}
                {row.state === "done" && <p className="flex items-center gap-1 font-semibold text-emerald-800"><CheckCircle2 className="h-3.5 w-3.5" />Received</p>}
              </div>
            </div>
            {row.result && <p className={`break-words font-semibold ${row.state === "done" ? "text-emerald-800" : "text-red-700"}`}>{row.result}</p>}
            {problem && row.state !== "done" && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-amber-900">
                <p className="flex min-w-0 gap-1.5"><AlertTriangle className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{problem}</span></p>
                <Button size="sm" variant="outline" disabled={busy || loading} onClick={() => onOpenOne(row.billId)}>Open this bill</Button>
              </div>
            )}
            {bill && !problem && row.state !== "done" && (
              <>
                <ul className="grid gap-1">
                  {unitsOf(bill).map((group) => {
                    const whole = group.length > 1 ? joinLines(group) : { qty: group[0]!.qty, unitExGst: group[0]!.unitExGst };
                    return (
                      <li key={group[0]!.lineId} className="flex flex-wrap justify-between gap-x-3 rounded border border-border/70 bg-white px-2 py-1.5">
                        <span className="min-w-0 font-semibold text-charcoal">{`${group[0]!.productName || group[0]!.name}${group.length > 1 ? ` (${group.length} lines)` : ""}`}</span>
                        <span className="text-slate">{`${whole.qty} at ${inrPrecise(whole.unitExGst)} before GST`}</span>
                      </li>
                    );
                  })}
                </ul>
                {joinableGroups(openLines(bill)).map((group) => (
                  <JoinChoice key={group[0]!.lineId} name={`join-${bill.billId}-${group[0]!.lineId}`} productName={group[0]!.productName || group[0]!.name} lines={group}
                    joined={joined[group[0]!.lineId] ?? false} onChange={(value) => { if (!busy) setJoined((all) => ({ ...all, [group[0]!.lineId]: value })); }} />
                ))}
                {bill.warnings.map((text) => <p key={text} className="flex gap-1.5 text-amber-900"><AlertTriangle className="h-3.5 w-3.5 shrink-0" />{text}</p>)}
                {row.loaded!.otherGodown && <p className="font-semibold text-amber-800">{`Moves the stock from ${bill.locationName || "its Zoho location"} to ${godownName} in Zoho`}</p>}
                {chargesOf(bill).map((doc) => {
                  const key = `${bill.billId}|${doc.zoho_line_id}`;
                  return (
                    <label key={key} className="flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5" disabled={busy} checked={!untickedCharges[key]} onChange={(e) => setUntickedCharges((all) => ({ ...all, [key]: !e.target.checked }))} />
                      <span>{`Count as a cost of these goods: ${doc.description} ${inrPrecise(countedCost(doc))}`}</span>
                    </label>
                  );
                })}
              </>
            )}
          </div>
        );
      })}
      {moves > 0 && <p className="text-xs font-semibold text-amber-800">{`${moves} of these bills will also move stock to ${godownName} in Zoho.`}</p>}
      <DialogFooter className="gap-2">
        <Button className="bg-navy text-white" disabled={busy || loading || !ready.length} onClick={() => void save()}>
          {busy ? "Saving…" : loading ? "Reading the bills…" : ready.length ? `Create ${batches} batch${batches === 1 ? "" : "es"} from ${ready.length} bill${ready.length === 1 ? "" : "s"}` : "Nothing to create"}
        </Button>
      </DialogFooter>
    </div>
  );
}
