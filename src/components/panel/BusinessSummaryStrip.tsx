import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Building2, Loader2 } from "lucide-react";
import { inr } from "@/lib/data";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { istTodayKey, type ReportRange } from "@/lib/report-range";
import { buildBusinessReport, type ZohoInvoiceRow, type ZohoPaymentRow } from "@/lib/zoho-business-report";

type Read = { invoices: ZohoInvoiceRow[]; payments: ZohoPaymentRow[] | null };

/**
 * The whole company for the dashboard's period, from Zoho Books (2 Dec 2026): what every location invoiced (Head
 * Office included, which the website's own cards never see), what is still due and what is overdue.
 */
export function BusinessSummaryStrip({ range }: { range: ReportRange }) {
  const [read, setRead] = useState<Read | null>(null);
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (STATIC_DATA_MODE || !range.valid) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const { zohoBusinessReport } = await import("@/lib/zoho-commerce.functions");
        const result = await zohoBusinessReport({ data: { from: range.fromDay, to: range.toDay } });
        if (active) { setRead(result); setProblem(""); }
      } catch (cause) {
        if (active) setProblem(cause instanceof Error ? cause.message : "Zoho Books could not be read");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [range.valid, range.fromDay, range.toDay]);
  const report = useMemo(() => (read ? buildBusinessReport({ invoices: read.invoices, payments: read.payments, today: istTodayKey() }) : null), [read]);
  if (STATIC_DATA_MODE) return null;
  return (
    <div className="mb-4 rounded-lg border border-gold/40 bg-ivory/70 p-3 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold text-navy"><Building2 className="h-4 w-4 text-gold" /> Whole business (Zoho Books, all locations)</p>
        <Link to="/admin/business-report" className="text-xs font-semibold text-gold hover:underline">Open Business Report</Link>
      </div>
      {loading && !report && <p className="mt-2 flex items-center gap-2 text-xs text-slate"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading Zoho Books…</p>}
      {problem && <p className="mt-2 text-xs font-semibold text-red-700">Zoho Books could not be read: {problem}</p>}
      {report && (
        <div className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate">Invoiced</span><span className="text-lg font-extrabold text-navy">{inr(report.all.invoiced)}</span><span className="block text-xs text-slate">{report.all.invoices} invoices</span></div>
          <div><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate">Outstanding</span><span className="text-lg font-extrabold text-navy">{inr(report.all.outstanding)}</span><span className="block text-xs text-red-700">{report.all.overdue > 0 ? `${inr(report.all.overdue)} overdue` : "nothing overdue"}</span></div>
          <div className="sm:col-span-2"><span className="block text-[11px] font-semibold uppercase tracking-wider text-slate">By location</span>
            <span className="flex flex-wrap gap-1.5 pt-1">{report.locations.length ? report.locations.map((l) => (
              <span key={l.name} className="rounded-full border border-border bg-white px-2 py-0.5 text-xs"><b className="text-navy">{l.name}</b> {inr(l.invoiced)}</span>
            )) : <span className="text-xs text-slate">No invoices in this period</span>}</span>
          </div>
        </div>
      )}
    </div>
  );
}
