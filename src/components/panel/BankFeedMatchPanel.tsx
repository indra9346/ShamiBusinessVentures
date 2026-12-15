import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Link2, RefreshCw } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Button } from "@/components/ui/button";
import { inrPrecise } from "@/lib/data";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { EMPTY_BANK_FEED_STATE, type BankFeedLineState, type BankFeedState } from "@/lib/bank-feed-match";
import { cn } from "@/lib/utils";

const errorText = (cause: unknown) => (cause instanceof Error ? cause.message : undefined);

const STATUS: Record<BankFeedLineState["status"], { label: string; tone: string }> = {
  matched: { label: "Matched", tone: "border-success/30 bg-success/10 text-success" },
  recording: { label: "Recording in Zoho", tone: "border-gold/40 bg-gold/10 text-navy" },
  waiting: { label: "Waiting", tone: "border-navy/15 bg-navy/5 text-navy" },
  skipped: { label: "Left for you", tone: "border-border bg-muted text-slate" },
  failed: { label: "Zoho refused", tone: "border-danger/30 bg-danger/5 text-danger" },
};

function bankDate(value: string) {
  const time = Date.parse(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  if (!Number.isFinite(time)) return value || "—";
  return new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function runTime(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

/** Demo (static data): the bank lines of 14-15 Dec 2026 as the live IDFC account showed them. */
function demoState(): BankFeedState {
  const at = new Date().toISOString();
  return {
    auto: true,
    lastRunAt: at,
    by: "Automatic (every 30 minutes)",
    problem: "",
    accounts: [{
      accountId: "3579709000000000900",
      accountName: "IDFC-CLK-60000000900",
      uncategorized: 4,
      lines: [
        { id: "D2", date: "2026-12-15", amount: 48654, utr: "HDFCH01475559684", orderNo: "CLK-577522-151226-001105", status: "recording", note: "Its payment is being recorded in Zoho Books; matched on the next run" },
        { id: "D3", date: "2026-12-14", amount: 5406, utr: "730109637918", orderNo: "CLK-577522-121226-193426", status: "recording", note: "Its payment is being recorded in Zoho Books; matched on the next run" },
        { id: "D4", date: "2026-12-14", amount: 12000, utr: "512345678901", orderNo: "", status: "skipped", note: "No website payment has this UTR (not a website order, or the UTR was not entered)" },
        { id: "D5", date: "2026-12-13", amount: 27030, utr: "091990383317", orderNo: "CLK-577522-131226-101010", status: "skipped", note: "Order CLK-577522-131226-101010: the website payment with this UTR is a different amount" },
      ],
    }],
    matched: [
      { id: "D1", date: "2026-12-14", amount: 21624, utr: "663540855897", orderNo: "CLK-577522-141226-120242", status: "matched", note: "Matched to the Zoho payment with reference 663540855897", at, accountName: "IDFC-CLK-60000000900" },
    ],
  };
}

/**
 * Admin > Payments & Matching (owner, 15 Dec 2026: "need automatic match should happen based on UTR"): each godown's
 * Zoho bank feed is matched to the customer's payment with the same UTR and amount, every 30 minutes. Pre-order
 * payments go to Zoho as the customer's advance at once, so they match too. What was matched, and why a line was left.
 */
export function BankFeedMatchPanel({ className }: { className?: string }) {
  const [state, setState] = useState<BankFeedState | null>(STATIC_DATA_MODE ? demoState() : null);
  const [problem, setProblem] = useState("");
  const [running, setRunning] = useState(false);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    if (STATIC_DATA_MODE) return;
    let live = true;
    void import("@/lib/zoho-commerce.functions")
      .then(({ getBankFeedMatch }) => getBankFeedMatch())
      .then((value) => { if (live) setState(value); })
      .catch((cause) => { if (live) { setState(EMPTY_BANK_FEED_STATE); setProblem(errorText(cause) ?? "Could not read the bank feed matching"); } });
    return () => { live = false; };
  }, []);

  const matchNow = async () => {
    setRunning(true);
    try {
      let next: BankFeedState;
      if (STATIC_DATA_MODE) {
        const before = state ?? demoState();
        next = { ...before, lastRunAt: new Date().toISOString(), by: "Admin (Match now)" };
      } else {
        const { runBankFeedMatchNow } = await import("@/lib/zoho-commerce.functions");
        next = await runBankFeedMatchNow();
      }
      setState(next);
      setProblem("");
      const fresh = next.matched.filter((row) => row.at >= next.lastRunAt).length;
      if (next.problem) toast.error("Bank feed not fully matched", { description: next.problem });
      else toast.success(fresh ? `${fresh} bank line${fresh === 1 ? "" : "s"} matched` : "Checked: nothing new to match");
    } catch (cause) {
      toast.error("Could not match the bank feed", { description: errorText(cause) });
    } finally {
      setRunning(false);
    }
  };

  const switchAuto = async () => {
    if (!state) return;
    setSwitching(true);
    try {
      const auto = !state.auto;
      if (STATIC_DATA_MODE) setState({ ...state, auto });
      else {
        const { setBankFeedAuto } = await import("@/lib/zoho-commerce.functions");
        setState(await setBankFeedAuto({ data: { auto } }));
      }
      toast.success(auto ? "Automatic matching is on" : "Automatic matching is off", { description: auto ? "Every 30 minutes" : "Use Match now when you want it" });
    } catch (cause) {
      toast.error("Could not change automatic matching", { description: errorText(cause) });
    } finally {
      setSwitching(false);
    }
  };

  const shownProblem = problem || state?.problem || "";

  return (
    <Panel
      id="bank-feed-match"
      title="Zoho bank feed matched by UTR"
      className={className ?? ""}
      action={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={!state || switching} onClick={() => void switchAuto()} data-bank-feed-auto={state?.auto ? "on" : "off"}>
            {state?.auto === false ? "Automatic: Off" : "Automatic: On"}
          </Button>
          <Button size="sm" disabled={!state || running} onClick={() => void matchNow()} data-bank-feed-run>
            <RefreshCw className={cn("mr-1 h-4 w-4", running && "animate-spin")} />
            {running ? "Matching…" : "Match now"}
          </Button>
        </div>
      }
    >
      <div className="space-y-1 text-sm text-slate">
        <p>Every 30 minutes, each money-in line in the godowns' Zoho bank accounts is matched to the customer's payment with the same UTR and the same amount. Nobody has to press Match in Zoho Books.</p>
        <p>Pre-order payments are recorded in Zoho Books at once, as the customer's advance, so their bank lines match too. When the goods arrive and the invoice is made, the advance is applied to it. It is never recorded twice.</p>
        <p>A line is left for you when it has no UTR, the amount is different, two orders have the same UTR, or the order was cancelled.</p>
      </div>
      <p className="mt-3 text-xs text-slate" data-bank-feed-last>
        {state === null ? "Loading…" : state.lastRunAt ? `Last checked ${runTime(state.lastRunAt)} · ${state.by}` : "Not checked yet"}
      </p>
      {shownProblem && (
        <p className="mt-3 flex items-start gap-1.5 rounded-md border border-danger/25 bg-danger/5 p-2 text-xs text-danger" data-bank-feed-problem>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{shownProblem}</span>
        </p>
      )}
      {state?.accounts.map((account) => (
        <div key={account.accountId} className="mt-4 rounded-md border border-border" data-bank-feed-account>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
            <p className="font-semibold text-navy">{account.accountName}</p>
            <p className="text-xs text-slate">{account.lines.length ? `${account.lines.length} bank line${account.lines.length === 1 ? "" : "s"} not matched yet` : "Every bank line is matched"}</p>
          </div>
          {account.lines.length > 0 && <LineTable lines={account.lines} />}
        </div>
      ))}
      <div className="mt-5" data-bank-feed-matched>
        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-navy">
          <CheckCircle2 className="h-4 w-4 text-success" /> Matched by UTR
        </p>
        {state?.matched.length ? (
          <LineTable lines={state.matched.slice(0, 30)} matchedAt />
        ) : (
          <p className="text-sm text-slate">Nothing matched yet.</p>
        )}
      </div>
    </Panel>
  );
}

function LineTable({ lines, matchedAt = false }: { lines: (BankFeedLineState & { at?: string; accountName?: string })[]; matchedAt?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-slate">
            <th className="px-3 py-2 font-medium">Bank date</th>
            <th className="px-3 py-2 text-right font-medium">Amount</th>
            <th className="px-3 py-2 font-medium">UTR</th>
            <th className="px-3 py-2 font-medium">Order</th>
            <th className="px-3 py-2 font-medium">{matchedAt ? "Matched" : "Status"}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} className="border-b border-border/60 align-top last:border-0" data-bank-feed-line={line.status}>
              <td className="whitespace-nowrap px-3 py-2">{bankDate(line.date)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-navy">{inrPrecise(line.amount)}</td>
              <td className="px-3 py-2 font-mono text-xs">{line.utr || "—"}</td>
              <td className="px-3 py-2 text-xs">{line.orderNo || "—"}</td>
              <td className="px-3 py-2">
                <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold", STATUS[line.status]?.tone)}>
                  {line.status === "matched" && <Link2 className="h-3 w-3" />}
                  {STATUS[line.status]?.label ?? line.status}
                </span>
                {matchedAt && line.at ? <span className="ml-2 text-xs text-slate">{runTime(line.at)}</span> : null}
                <p className="mt-1 text-xs text-slate">{line.note}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
