import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Building2, CalendarClock, CheckCircle2, Download, FileSpreadsheet, HandCoins, Landmark, Pencil, Plus, Receipt, Search, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard } from "@/components/panel/widgets";
import { usePaged } from "@/components/panel/pager";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { adminNav } from "@/lib/panel-nav";
import { useApp } from "@/lib/store";
import { downloadXlsx } from "@/lib/xlsx";
import { istToday } from "@/lib/preorder";
import { cn } from "@/lib/utils";
import {
  DEDUCTEE_CODES, REASONS, STATES, TDS_SECTIONS, TAN_RE, challanDetail, challanTotal, challansToPay, cleanPan, dayText, deducteeCodeFromPan,
  deductionProblem, deductionTax, depositDue, form26QChecks, form26QFileName, form26QSheets, fyLabel, fyStartOf, lateDepositInterest, panProblem,
  pinProblem, bsrProblem, serialProblem, quarterData, quarterLabel, quarterOf, quarterRange, returnDue, sectionLabel, sectionOf, suggestedRate, tdsOf,
  REPORT_KINDS, tdsReport, tdsReportFileName, tdsReportSheets, type TdsReportKind,
  type Challan, type Deductee, type Deduction, type Deductor, type Quarter,
} from "@/lib/tds";
import {
  loadTdsBook, removeChallan, removeDeduction, saveChallan, saveDeductee, saveDeduction, saveDeductor, type DeductionInput, type TdsBook,
} from "@/lib/tds-data";

/*
 * Admin › TDS & Challans (client, 14 Dec 2026, with the CA's Form 26Q "TDS-challans" sheet: "implement this accurately …
 * like how the official zoho and other firms maintain"). Record every payment with TDS, see what must be paid and by
 * when, record the challan once it is paid at the bank, and download the quarter's Form 26Q sheet exactly as the CA's
 * utility wants it (tabs "Challan" and "Annexure").
 */
export const Route = createFileRoute("/admin/tds")({
  head: () => ({ meta: [{ title: "TDS & Challans | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminTds,
});

type Tab = "overview" | "deductions" | "challans" | "reports" | "deductees" | "company";
const TABS: { key: Tab; label: string }[] = [
  { key: "overview", label: "Overview" },
  { key: "deductions", label: "Deductions" },
  { key: "challans", label: "Challans" },
  { key: "reports", label: "Reports" },
  { key: "deductees", label: "Deductees" },
  { key: "company", label: "Company & TAN" },
];
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const inputCls = "h-9 w-full rounded-md border border-border bg-card px-2.5 text-sm text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";
const btnPrimary = "inline-flex items-center gap-1.5 rounded-md bg-navy px-3.5 py-2 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-50";
const btnGhost = "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm font-semibold text-navy hover:border-gold disabled:opacity-50";
const chip = (on: boolean) => cn("rounded-full border px-3 py-1 text-xs font-semibold", on ? "border-navy bg-navy text-white" : "border-border bg-card text-navy hover:border-gold");
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function AdminTds() {
  const { user } = useApp();
  const byName = user?.name ?? "Admin";
  const today = istToday();
  const [book, setBook] = useState<TdsBook | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [fy, setFy] = useState(fyStartOf(today));
  const [q, setQ] = useState<Quarter>(quarterOf(today));
  const [editDeduction, setEditDeduction] = useState<Deduction | "new" | null>(null);
  const [editDeductee, setEditDeductee] = useState<Deductee | "new" | null>(null);
  const [editChallan, setEditChallan] = useState<{ challan: Challan | null; section?: string; ids?: string[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<{ kind: "deduction" | "challan"; id: string; label: string } | null>(null);

  const reload = useCallback(async () => {
    try { setBook(await loadTdsBook()); setFailed(null); }
    catch (error) { setFailed(error instanceof Error ? error.message : String(error)); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const input = book ? { deductor: book.deductor, fyStart: fy, quarter: q, challans: book.challans, deductions: book.deductions, deductees: book.deductees } : null;
  const qd = useMemo(() => (input ? quarterData(input) : null), [book, fy, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const checks = useMemo(() => (input ? form26QChecks(input) : []), [book, fy, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const toPay = useMemo(() => challansToPay(book?.deductions ?? []), [book]);
  const people = useMemo(() => new Map((book?.deductees ?? []).map((d) => [d.id, d])), [book]);
  const challanNo = useMemo(() => new Map((qd?.challans ?? []).map((c, i) => [c.id, i + 1])), [qd]);

  const fys = useMemo(() => {
    const set = new Set<number>([fyStartOf(today), fyStartOf(today) - 1]);
    for (const d of book?.deductions ?? []) set.add(fyStartOf(d.paidOn));
    return [...set].sort((a, b) => b - a);
  }, [book, today]);

  const deducted = (qd?.deductions ?? []).reduce((s, d) => s + deductionTax(d), 0);
  const paid = (qd?.deductions ?? []).filter((d) => d.challanId).reduce((s, d) => s + deductionTax(d), 0);
  const unpaidAll = toPay.reduce((s, g) => s + g.tds, 0);
  const overdue = toPay.filter((g) => g.due < today);
  const due = returnDue(fy, q);
  const dueIn = daysBetween(today, due);

  const download = () => {
    if (!input) return;
    const errors = checks.filter((c) => c.level === "error");
    if (errors.length) { toast.error(errors[0]!.text); return; }
    downloadXlsx(form26QFileName(fy, q, book!.deductor.tan), form26QSheets(input));
    toast.success(`Form 26Q for ${quarterLabel(fy, q)} downloaded`);
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="TDS & Challans" subtitle="Tax deducted at source: deductions, challans paid at the bank, and the quarterly Form 26Q sheet for the CA">
      {failed && (
        <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {`TDS records could not be read (${failed}).`}
        </p>
      )}

      {/* Quarter */}
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 shadow-card" data-tds-quarter="">
        <CalendarClock className="h-4 w-4 text-gold" />
        <label className="text-xs font-semibold text-slate" htmlFor="tds-fy">Financial year</label>
        <select id="tds-fy" value={fy} onChange={(e) => setFy(Number(e.target.value))} className="h-8 rounded-md border border-border bg-card px-2 text-sm font-semibold text-navy">
          {fys.map((y) => <option key={y} value={y}>FY {fyLabel(y)}</option>)}
        </select>
        <div className="flex flex-wrap gap-1.5">
          {([1, 2, 3, 4] as Quarter[]).map((n) => (
            <button key={n} type="button" className={chip(q === n)} onClick={() => setQ(n)} aria-pressed={q === n}>
              {quarterLabel(fy, n).replace(` FY ${fyLabel(fy)}`, "")}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard compact label="TDS deducted" value={inr(deducted)} description={`${qd?.deductions.length ?? 0} deductions in ${quarterLabel(fy, q)}`} icon={Receipt} onClick={() => setTab("deductions")} />
        <StatCard compact label="Paid by challans" value={inr(paid)} description={`${qd?.challans.length ?? 0} challans`} icon={Landmark} onClick={() => setTab("challans")} />
        <StatCard compact highlight={unpaidAll > 0} label="To pay now" value={inr(unpaidAll)}
          description={overdue.length ? `${overdue.length} overdue: pay with interest` : toPay[0] ? `Next due ${dayText(toPay[0].due)}` : "Nothing waiting"} icon={HandCoins} onClick={() => setTab("overview")} />
        <StatCard compact label="Form 26Q due" value={dayText(due)} description={dueIn >= 0 ? `${dueIn} days left` : `${-dueIn} days late (₹200 a day fee)`} icon={FileSpreadsheet} onClick={() => setTab("overview")} />
      </div>

      <div className="mt-5 flex gap-1 overflow-x-auto border-b border-border" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => setTab(t.key)} data-tds-tab={t.key}
            className={cn("shrink-0 border-b-2 px-3.5 py-2 text-sm font-semibold", tab === t.key ? "border-gold text-navy" : "border-transparent text-slate hover:text-navy")}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-4">
        {!book ? <p className="text-sm text-slate">Loading TDS records…</p> : tab === "overview" ? (
          <>
            <Panel title="Challans to pay" action={<button type="button" className={btnGhost} onClick={() => setEditDeduction("new")}><Plus className="h-4 w-4" />New deduction</button>}>
              {toPay.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />Every deduction is paid by a challan.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm" data-tds-to-pay="">
                    <thead className="text-[11px] uppercase tracking-wide text-slate">
                      <tr><th className="py-2 pr-3">Section</th><th className="py-2 pr-3">Deductions</th><th className="py-2 pr-3 text-right">TDS to pay</th><th className="py-2 pr-3">Pay by</th><th className="py-2" /></tr>
                    </thead>
                    <tbody>
                      {toPay.map((g) => {
                        const late = g.due < today;
                        const interest = late ? (book.deductions.filter((d) => g.ids.includes(d.id)).reduce((s, d) => s + lateDepositInterest(d.tds, d.deductedOn, today), 0)) : 0;
                        return (
                          <tr key={g.sectionCode} className="border-t border-border">
                            <td className="py-2.5 pr-3"><SectionName code={g.sectionCode} /></td>
                            <td className="py-2.5 pr-3">{g.count}</td>
                            <td className="py-2.5 pr-3 text-right font-semibold text-navy">{inr(g.tds)}</td>
                            <td className="py-2.5 pr-3">
                              <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", late ? "bg-red-50 text-danger" : "bg-amber-50 text-amber-800")}>{dayText(g.due)}</span>
                              {late && <span className="ml-2 text-xs text-danger">{`Late: interest about ${inr(interest)} if paid today`}</span>}
                            </td>
                            <td className="py-2.5 text-right">
                              <button type="button" className={btnPrimary} onClick={() => setEditChallan({ challan: null, section: g.sectionCode, ids: g.ids })} data-pay-section={g.sectionCode}>
                                <Landmark className="h-4 w-4" />Record challan
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 text-xs text-slate">Pay on the income tax portal (e-Pay Tax, challan for TDS, minor head 200) by the 7th of next month; March by 30 April. Then record the challan here with the BSR code, date and serial number from the receipt.</p>
            </Panel>

            <Panel title={`Form 26Q · ${quarterLabel(fy, q)}`} action={
              <button type="button" className={btnPrimary} onClick={download} data-download-26q=""><Download className="h-4 w-4" />Download Form 26Q (Excel)</button>
            }>
              <div className="grid gap-3 sm:grid-cols-3">
                <Fact label="Deductions" value={String(qd?.deductions.length ?? 0)} />
                <Fact label="Challans" value={String(qd?.challans.length ?? 0)} />
                <Fact label="Return due" value={dayText(due)} />
              </div>
              <ul className="mt-4 space-y-1.5" data-26q-checks="">
                {checks.length === 0 && <li className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" />Ready for the CA: every deduction is paid and the challans add up.</li>}
                {checks.map((c) => (
                  <li key={c.text} className={cn("flex items-start gap-2 text-sm", c.level === "error" ? "text-danger" : "text-amber-800")}>
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{c.text}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-slate">The file has the same two tabs as the CA's sheet, Challan and Annexure, in the same columns and order. Rates and sections are suggestions: the CA has the final word.</p>
            </Panel>
          </>
        ) : tab === "deductions" ? (
          <DeductionsTab book={book} rows={qd?.deductions ?? []} people={people} challanNo={challanNo} quarter={quarterLabel(fy, q)}
            onNew={() => setEditDeduction("new")} onEdit={setEditDeduction} onImport={() => setImporting(true)}
            onRemove={(d) => setRemoving({ kind: "deduction", id: d.id, label: `${people.get(d.deducteeId)?.name ?? ""} · ${inr(d.tds)}` })} />
        ) : tab === "challans" ? (
          <ChallansTab book={book} rows={qd?.challans ?? []} quarter={quarterLabel(fy, q)} onNew={() => setEditChallan({ challan: null })}
            onEdit={(c) => setEditChallan({ challan: c })} onRemove={(c) => setRemoving({ kind: "challan", id: c.id, label: `${c.bsrCode} · ${dayText(c.depositedOn)} · ${c.challanSerial}` })} />
        ) : tab === "reports" ? (
          <ReportsTab book={book} fy={fy} q={q} />
        ) : tab === "deductees" ? (
          <DeducteesTab book={book} fy={fy} onNew={() => setEditDeductee("new")} onEdit={setEditDeductee} />
        ) : (
          <CompanyTab deductor={book.deductor} onSaved={reload} />
        )}
      </div>

      {book && editDeductee && (
        <DeducteeDialog book={book} deductee={editDeductee === "new" ? null : editDeductee} onClose={() => setEditDeductee(null)} onSaved={reload} />
      )}
      {book && editDeduction && (
        <DeductionDialog book={book} deduction={editDeduction === "new" ? null : editDeduction} byName={byName} today={today}
          onClose={() => setEditDeduction(null)} onSaved={reload} onNewDeductee={() => setEditDeductee("new")} />
      )}
      {book && editChallan && (
        <ChallanDialog book={book} challan={editChallan.challan} section={editChallan.section} preset={editChallan.ids} byName={byName} today={today}
          onClose={() => setEditChallan(null)} onSaved={reload} />
      )}
      {book && importing && <PayoutImportDialog book={book} byName={byName} onClose={() => setImporting(false)} onSaved={reload} />}
      {removing && (
        <RemoveDialog what={removing.kind === "challan" ? "challan" : "deduction"} label={removing.label} onClose={() => setRemoving(null)}
          onConfirm={async (reason) => {
            if (removing.kind === "challan") await removeChallan(removing.id, reason);
            else await removeDeduction(removing.id, reason, byName);
            toast.success(removing.kind === "challan" ? "Challan removed; its deductions are waiting for a challan again" : "Deduction removed");
            setRemoving(null);
            await reload();
          }} />
      )}
    </PanelLayout>
  );
}

function SectionName({ code }: { code: string }) {
  const s = sectionOf(code);
  return (
    <span className="block min-w-0">
      <span className="font-semibold text-navy">{code}</span>
      {s && <span className="block text-xs text-slate">{s.nature}{s.old ? ` (old ${s.old})` : ""}</span>}
    </span>
  );
}
const Fact = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-md border border-border bg-ivory/60 px-3 py-2"><p className="text-[11px] font-semibold uppercase tracking-wide text-slate">{label}</p><p className="mt-0.5 text-lg font-bold text-navy">{value}</p></div>
);
const Field = ({ label, hint, error, children, wide }: { label: string; hint?: string | undefined; error?: string | null | undefined; children: ReactNode; wide?: boolean | undefined }) => (
  <label className={cn("block", wide && "sm:col-span-2")}>
    <span className="text-xs font-semibold text-charcoal">{label}</span>
    <span className="mt-1 block">{children}</span>
    {error ? <span className="mt-1 block text-xs text-danger">{error}</span> : hint ? <span className="mt-1 block text-[11px] text-slate">{hint}</span> : null}
  </label>
);
function SectionSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} aria-label="Section">
      <option value="">Choose the section</option>
      <optgroup label="Usual for the business">
        {TDS_SECTIONS.filter((s) => s.common).map((s) => <option key={s.code} value={s.code}>{sectionLabel(s.code)}</option>)}
      </optgroup>
      <optgroup label="All sections">
        {TDS_SECTIONS.filter((s) => !s.common).map((s) => <option key={s.code} value={s.code}>{sectionLabel(s.code)}</option>)}
      </optgroup>
    </select>
  );
}
function Modal({ title, subtitle, onClose, children, footer, wide }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className={cn("flex max-h-[92vh] w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 [&>button]:hidden", wide ? "max-w-3xl" : "max-w-xl")}>
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <DialogTitle className="text-lg font-semibold text-navy">{title}</DialogTitle>
            <DialogDescription className={subtitle ? "mt-0.5 text-xs text-slate" : "sr-only"}>{subtitle ?? title}</DialogDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-danger hover:bg-red-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-ivory/50 px-5 py-3">{footer}</div>
      </DialogContent>
    </Dialog>
  );
}

// ---------------- Deductions ----------------
function DeductionsTab({ book, rows, people, challanNo, quarter, onNew, onEdit, onImport, onRemove }: {
  book: TdsBook; rows: Deduction[]; people: Map<string, Deductee>; challanNo: Map<string, number>; quarter: string;
  onNew: () => void; onEdit: (d: Deduction) => void; onImport: () => void; onRemove: (d: Deduction) => void;
}) {
  const [status, setStatus] = useState<"all" | "unpaid" | "paid">("all");
  const [search, setSearch] = useState("");
  const shown = rows.filter((d) => (status === "all" || (status === "paid") === Boolean(d.challanId))
    && (!search.trim() || `${people.get(d.deducteeId)?.name} ${people.get(d.deducteeId)?.pan} ${d.sectionCode} ${d.referenceNo}`.toLowerCase().includes(search.trim().toLowerCase())));
  const challans = new Map(book.challans.map((c) => [c.id, c]));
  // Zoho-style pages (bottom right); the total row still adds up every deduction shown by the filters.
  const paged = usePaged(shown, "tds-entries", 100);
  return (
    <Panel title={`Deductions · ${quarter}`} action={<>
      <button type="button" className={btnGhost} onClick={onImport} data-import-payouts=""><HandCoins className="h-4 w-4" />From partner payouts</button>
      <button type="button" className={btnPrimary} onClick={onNew} data-new-deduction=""><Plus className="h-4 w-4" />New deduction</button>
    </>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(["all", "unpaid", "paid"] as const).map((s) => <button key={s} type="button" className={chip(status === s)} onClick={() => setStatus(s)}>{s === "all" ? "All" : s === "unpaid" ? "Not paid yet" : "Paid by challan"}</button>)}
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, PAN, section" aria-label="Search deductions" className={cn(inputCls, "h-8 pl-8 text-xs")} />
        </div>
      </div>
      {shown.length === 0 ? <p className="text-sm text-slate">No deductions here. Add one with New deduction, or bring in channel partner payouts.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm" data-tds-deductions="">
            <thead className="text-[11px] uppercase tracking-wide text-slate">
              <tr><th className="py-2 pr-3">Paid on</th><th className="py-2 pr-3">Deductee</th><th className="py-2 pr-3">Section</th><th className="py-2 pr-3 text-right">Amount</th><th className="py-2 pr-3 text-right">Rate</th><th className="py-2 pr-3 text-right">TDS</th><th className="py-2 pr-3">Challan</th><th className="py-2" /></tr>
            </thead>
            <tbody>
              {paged.rows.map((d) => {
                const p = people.get(d.deducteeId);
                const c = d.challanId ? challans.get(d.challanId) : undefined;
                return (
                  <tr key={d.id} className="border-t border-border align-top">
                    <td className="py-2.5 pr-3 whitespace-nowrap">{dayText(d.paidOn)}</td>
                    <td className="py-2.5 pr-3"><span className="font-semibold text-navy">{p?.name ?? "—"}</span><span className="block text-xs text-slate">{p?.pan || "No PAN"}{d.source === "partner_payout" ? " · partner payout" : ""}{d.referenceNo ? ` · ${d.referenceNo}` : ""}</span></td>
                    <td className="py-2.5 pr-3 text-xs"><SectionName code={d.sectionCode} /></td>
                    <td className="py-2.5 pr-3 text-right">{inr(d.amountPaid)}</td>
                    <td className="py-2.5 pr-3 text-right">{d.rate}%{d.reason && <span className="ml-1 rounded bg-sky-50 px-1 text-[10px] font-bold text-sky-800">{d.reason}</span>}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-navy">{inr(deductionTax(d))}</td>
                    <td className="py-2.5 pr-3 text-xs">
                      {c ? <span className="text-emerald-700">{challanDetail(challanNo.get(c.id) ?? 0, c)}</span>
                        : <span className={cn("rounded-full px-2 py-0.5 font-semibold", depositDue(d.deductedOn) < istToday() ? "bg-red-50 text-danger" : "bg-amber-50 text-amber-800")}>{`Not paid · due ${dayText(depositDue(d.deductedOn))}`}</span>}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <button type="button" aria-label="Edit deduction" onClick={() => onEdit(d)} className="rounded p-1.5 text-navy hover:bg-ivory"><Pencil className="h-4 w-4" /></button>
                      {!d.challanId && <button type="button" aria-label="Remove deduction" onClick={() => onRemove(d)} className="rounded p-1.5 text-danger hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr className="border-t-2 border-border font-semibold text-navy">
              <td className="py-2.5 pr-3" colSpan={3}>{`${shown.length} deductions`}</td>
              <td className="py-2.5 pr-3 text-right">{inr(shown.reduce((s, d) => s + d.amountPaid, 0))}</td><td />
              <td className="py-2.5 pr-3 text-right">{inr(shown.reduce((s, d) => s + deductionTax(d), 0))}</td><td colSpan={2} />
            </tr></tfoot>
          </table>
        </div>
      )}
      {paged.pager}
    </Panel>
  );
}

function DeductionDialog({ book, deduction, byName, today, onClose, onSaved, onNewDeductee }: {
  book: TdsBook; deduction: Deduction | null; byName: string; today: string; onClose: () => void; onSaved: () => Promise<void> | void; onNewDeductee: () => void;
}) {
  const locked = Boolean(deduction?.challanId);
  const [f, setF] = useState<DeductionInput>(() => deduction ? { ...deduction } : {
    deducteeId: "", sectionCode: "", amountPaid: 0, paidOn: today, deductedOn: today, rate: 0, tds: 0, surcharge: 0, educationCess: 0, higherCess: 0,
    reason: "", certificateNo: "", referenceNo: "", note: "", source: "manual", sourceId: "",
  });
  const [tdsTyped, setTdsTyped] = useState(Boolean(deduction));
  const [busy, setBusy] = useState(false);
  const person = book.deductees.find((d) => d.id === f.deducteeId);
  const suggestion = person && f.sectionCode ? suggestedRate(f.sectionCode, person.deducteeCode, person.pan, f.reason === "A" ? person.certificateRate : null) : null;
  const set = (patch: Partial<DeductionInput>) => setF((old) => {
    const next = { ...old, ...patch };
    if (!tdsTyped && ("amountPaid" in patch || "rate" in patch)) next.tds = tdsOf(next.amountPaid, next.rate);
    return next;
  });
  const pickPerson = (id: string) => {
    const p = book.deductees.find((d) => d.id === id);
    const section = f.sectionCode || p?.defaultSection || "";
    const rate = p && section ? suggestedRate(section, p.deducteeCode, p.pan) : null;
    set({ deducteeId: id, sectionCode: section, ...(rate !== null ? { rate } : {}), ...(p?.certificateNo ? {} : {}) });
  };
  const pickSection = (code: string) => {
    const rate = person ? suggestedRate(code, person.deducteeCode, person.pan, f.reason === "A" ? person.certificateRate : null) : null;
    set({ sectionCode: code, ...(rate !== null ? { rate } : {}) });
  };
  const problem = deductionProblem(f);
  const save = async () => {
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      await saveDeduction(deduction?.id ?? null, f, byName);
      toast.success(deduction ? "Deduction saved" : `Deduction of ${inr(f.tds)} recorded: pay it by ${dayText(depositDue(f.deductedOn))}`);
      onClose(); await onSaved();
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const active = book.deductees.filter((d) => !d.archivedAt);
  return (
    <Modal title={deduction ? "Edit deduction" : "New deduction"} subtitle="A payment or credit on which tax is deducted (one row of the Annexure)" onClose={onClose} wide
      footer={<>
        <button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy} data-save-deduction="">Save</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
        {f.amountPaid > 0 && <span className="ml-auto text-sm text-slate">{`TDS ${inr(f.tds)} · pay by ${dayText(depositDue(f.deductedOn))}`}</span>}
      </>}>
      {locked && <p className="mb-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">This deduction is paid by a challan, so its section and amounts are locked. Remove it from the challan to change them.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Deductee*" wide hint={person ? `${person.pan || "No PAN"} · ${DEDUCTEE_CODES.find((c) => c.code === person.deducteeCode)?.label ?? ""}` : undefined}>
          <div className="flex gap-2">
            <select value={f.deducteeId} onChange={(e) => pickPerson(e.target.value)} className={inputCls} aria-label="Deductee" disabled={locked}>
              <option value="">Choose who was paid</option>
              {active.map((d) => <option key={d.id} value={d.id}>{d.name}{d.pan ? ` (${d.pan})` : ""}</option>)}
            </select>
            <button type="button" className={cn(btnGhost, "shrink-0")} onClick={onNewDeductee}><Plus className="h-4 w-4" />New</button>
          </div>
        </Field>
        <Field label="Section*" wide hint={suggestion !== null ? `Suggested rate ${suggestion}%${person && !person.pan.match(/^[A-Z]{5}[0-9]{4}[A-Z]$/) ? " (no PAN: higher rate)" : ""}` : undefined}>
          <SectionSelect value={f.sectionCode} onChange={pickSection} />
        </Field>
        <Field label="Amount paid or credited (₹)*"><input type="number" min={0} step="0.01" inputMode="decimal" className={inputCls} value={f.amountPaid || ""} onChange={(e) => set({ amountPaid: Number(e.target.value) })} aria-label="Amount paid" disabled={locked} /></Field>
        <Field label="Rate (%)*" hint={suggestion !== null && suggestion !== f.rate ? `Suggested ${suggestion}%` : undefined}>
          <input type="number" min={0} max={100} step="0.01" className={inputCls} value={f.rate} onChange={(e) => set({ rate: Number(e.target.value) })} aria-label="Rate" disabled={locked} />
        </Field>
        <Field label="Date paid or credited*"><input type="date" className={inputCls} value={f.paidOn} onChange={(e) => set({ paidOn: e.target.value, ...(f.deductedOn === f.paidOn ? { deductedOn: e.target.value } : {}) })} aria-label="Date paid" /></Field>
        <Field label="Date tax deducted*" hint={`Pay to the government by ${dayText(depositDue(f.deductedOn))}`}><input type="date" className={inputCls} value={f.deductedOn} onChange={(e) => set({ deductedOn: e.target.value })} aria-label="Date deducted" /></Field>
        <Field label="TDS (₹)*" hint={tdsTyped ? "Typed by you" : "Amount × rate, rounded to the rupee"}>
          <input type="number" min={0} step="1" className={inputCls} value={f.tds} onChange={(e) => { setTdsTyped(true); setF((o) => ({ ...o, tds: Number(e.target.value) })); }} aria-label="TDS amount" disabled={locked} />
        </Field>
        <Field label="Reason for no or lower deduction">
          <select value={f.reason} onChange={(e) => set({ reason: e.target.value, ...(e.target.value === "A" && person?.certificateNo ? { certificateNo: person.certificateNo } : {}) })} className={inputCls} aria-label="Reason">
            {REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
          </select>
        </Field>
        {f.reason === "A" && <Field label="Certificate number u/s 197*"><input className={inputCls} value={f.certificateNo} onChange={(e) => set({ certificateNo: e.target.value.toUpperCase() })} aria-label="Certificate number" /></Field>}
        <Field label="Surcharge (₹)"><input type="number" min={0} className={inputCls} value={f.surcharge || ""} onChange={(e) => set({ surcharge: Number(e.target.value) })} disabled={locked} aria-label="Surcharge" /></Field>
        <Field label="Education cess (₹)"><input type="number" min={0} className={inputCls} value={f.educationCess || ""} onChange={(e) => set({ educationCess: Number(e.target.value) })} disabled={locked} aria-label="Education cess" /></Field>
        <Field label="Bill / reference number" hint="Shown as Deductee/Party Reference No"><input className={inputCls} value={f.referenceNo} onChange={(e) => set({ referenceNo: e.target.value })} aria-label="Reference number" /></Field>
        <Field label="Note"><input className={inputCls} value={f.note} onChange={(e) => set({ note: e.target.value })} aria-label="Note" /></Field>
      </div>
    </Modal>
  );
}

function PayoutImportDialog({ book, byName, onClose, onSaved }: { book: TdsBook; byName: string; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const done = new Set(book.deductions.filter((d) => !d.removedAt && d.source === "partner_payout").map((d) => d.sourceId));
  const open = book.payouts.filter((p) => !done.has(p.id));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [section, setSection] = useState("393(1)-1(ii)");
  const [pans, setPans] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const deducteeOf = (partnerId: string) => book.deductees.find((d) => !d.archivedAt && d.source === "partner" && d.sourceId === partnerId);
  const partners = [...new Set(open.filter((p) => picked.has(p.id)).map((p) => p.partnerId))];
  const needPan = partners.filter((id) => !deducteeOf(id));
  const go = async () => {
    for (const id of needPan) {
      const pan = cleanPan(pans[id] ?? "");
      const problem = panProblem(pan);
      if (problem) { toast.error(`${open.find((p) => p.partnerId === id)?.partnerName}: ${problem}`); return; }
    }
    setBusy(true);
    try {
      const ids = new Map<string, Deductee>();
      for (const id of partners) {
        let dee = deducteeOf(id);
        if (!dee) {
          const pan = cleanPan(pans[id] ?? "");
          const person = book.people.find((x) => x.id === id);
          const newId = await saveDeductee(null, { name: person?.name ?? open.find((p) => p.partnerId === id)!.partnerName, pan, deducteeCode: deducteeCodeFromPan(pan) ?? "01",
            address1: person?.address ?? "", address2: "", stateCode: "15", pin: "", email: person?.email ?? "", phone: person?.phone ?? "", defaultSection: section,
            certificateNo: "", certificateRate: null, source: "partner", sourceId: id });
          dee = { id: newId, name: person?.name ?? "", pan, deducteeCode: deducteeCodeFromPan(pan) ?? "01", address1: "", address2: "", stateCode: "15", pin: "", email: "", phone: "",
            defaultSection: section, certificateNo: "", certificateRate: null, source: "partner", sourceId: id, archivedAt: null };
        }
        ids.set(id, dee);
      }
      let count = 0;
      for (const p of open.filter((x) => picked.has(x.id))) {
        const dee = ids.get(p.partnerId)!;
        const rate = suggestedRate(section, dee.deducteeCode, dee.pan) ?? 2;
        await saveDeduction(null, { deducteeId: dee.id, sectionCode: section, amountPaid: p.amount, paidOn: p.paidOn, deductedOn: p.paidOn, rate, tds: tdsOf(p.amount, rate),
          surcharge: 0, educationCess: 0, higherCess: 0, reason: "", certificateNo: "", referenceNo: p.payoutNo, note: "Commission payout to channel partner",
          source: "partner_payout", sourceId: p.id }, byName);
        count += 1;
      }
      toast.success(`${count} payout${count === 1 ? "" : "s"} added as deductions`);
      onClose(); await onSaved();
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Deductions from partner payouts" subtitle="Commission paid to channel partners: tick the payouts to record TDS on" onClose={onClose} wide
      footer={<>
        <button type="button" className={btnPrimary} disabled={busy || picked.size === 0} onClick={() => void go()} data-import-go="">{`Add ${picked.size} deduction${picked.size === 1 ? "" : "s"}`}</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      </>}>
      <Field label="Section" wide><SectionSelect value={section} onChange={setSection} /></Field>
      {open.length === 0 ? <p className="mt-4 text-sm text-slate">Every paid payout already has its TDS recorded.</p> : (
        <ul className="mt-4 divide-y divide-border rounded-md border border-border" data-payout-list="">
          {open.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" className="h-4 w-4 accent-navy" checked={picked.has(p.id)} aria-label={`Payout ${p.payoutNo}`}
                onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} />
              <span className="min-w-0 flex-1"><span className="font-semibold text-navy">{p.partnerName}</span><span className="block text-xs text-slate">{`${p.payoutNo} · ${dayText(p.paidOn)}`}</span></span>
              <span className="font-semibold text-navy">{inr(p.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {needPan.length > 0 && (
        <div className="mt-4 space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
          <p className="text-xs font-semibold text-amber-900">PAN needed (once per partner):</p>
          {needPan.map((id) => (
            <label key={id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-40 font-semibold text-navy">{open.find((p) => p.partnerId === id)?.partnerName}</span>
              <input className={cn(inputCls, "w-44 uppercase")} placeholder="ABCDE1234F or PANNOTAVBL" value={pans[id] ?? ""} aria-label="Partner PAN"
                onChange={(e) => setPans((m) => ({ ...m, [id]: e.target.value }))} />
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------- Challans ----------------
function ChallansTab({ book, rows, quarter, onNew, onEdit, onRemove }: { book: TdsBook; rows: Challan[]; quarter: string; onNew: () => void; onEdit: (c: Challan) => void; onRemove: (c: Challan) => void }) {
  const count = (id: string) => book.deductions.filter((d) => d.challanId === id).length;
  const paged = usePaged(rows, "tds-challans", 100);
  return (
    <Panel title={`Challans · ${quarter}`} action={<button type="button" className={btnPrimary} onClick={onNew} data-new-challan=""><Plus className="h-4 w-4" />Record challan</button>}>
      {rows.length === 0 ? <p className="text-sm text-slate">No challans for this quarter yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm" data-tds-challans="">
            <thead className="text-[11px] uppercase tracking-wide text-slate">
              <tr><th className="py-2 pr-3">S. No.</th><th className="py-2 pr-3">Deposited</th><th className="py-2 pr-3">BSR · Serial</th><th className="py-2 pr-3">Section</th><th className="py-2 pr-3 text-right">TDS</th><th className="py-2 pr-3 text-right">Interest + fee</th><th className="py-2 pr-3 text-right">Total paid</th><th className="py-2 pr-3">Deductions</th><th className="py-2" /></tr>
            </thead>
            <tbody>
              {paged.rows.map((c, i) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="py-2.5 pr-3">{paged.offset + i + 1}</td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">{dayText(c.depositedOn)}</td>
                  <td className="py-2.5 pr-3 font-mono text-xs">{`${c.bsrCode} · ${c.challanSerial}`}{c.bookEntry && <span className="ml-1 rounded bg-slate-100 px-1 font-sans text-[10px]">Book entry</span>}</td>
                  <td className="py-2.5 pr-3 text-xs"><SectionName code={c.sectionCode} /></td>
                  <td className="py-2.5 pr-3 text-right">{inr(c.tds + c.surcharge + c.educationCess + c.higherCess)}</td>
                  <td className="py-2.5 pr-3 text-right">{inr(c.interest + c.fee + c.other)}</td>
                  <td className="py-2.5 pr-3 text-right font-semibold text-navy">{inr(challanTotal(c))}</td>
                  <td className="py-2.5 pr-3">{count(c.id)}</td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <button type="button" aria-label="Edit challan" onClick={() => onEdit(c)} className="rounded p-1.5 text-navy hover:bg-ivory"><Pencil className="h-4 w-4" /></button>
                    <button type="button" aria-label="Remove challan" onClick={() => onRemove(c)} className="rounded p-1.5 text-danger hover:bg-red-50"><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paged.pager}
    </Panel>
  );
}

function ChallanDialog({ book, challan, section, preset, byName, today, onClose, onSaved }: {
  book: TdsBook; challan: Challan | null; section?: string | undefined; preset?: string[] | undefined; byName: string; today: string; onClose: () => void; onSaved: () => Promise<void> | void;
}) {
  const [sectionCode, setSection] = useState(challan?.sectionCode ?? section ?? "");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(challan ? book.deductions.filter((d) => d.challanId === challan.id).map((d) => d.id) : preset ?? []));
  const [f, setF] = useState({ bsrCode: challan?.bsrCode ?? "", depositedOn: challan?.depositedOn ?? today, challanSerial: challan?.challanSerial ?? "", chequeNo: challan?.chequeNo ?? "",
    interest: challan?.interest ?? 0, fee: challan?.fee ?? 0, other: challan?.other ?? 0, bookEntry: challan?.bookEntry ?? false, minorHead: challan?.minorHead ?? "200", cin: challan?.cin ?? "", note: challan?.note ?? "" });
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const people = new Map(book.deductees.map((d) => [d.id, d]));
  const choices = book.deductions.filter((d) => !d.removedAt && d.sectionCode === sectionCode && (!d.challanId || d.challanId === challan?.id))
    .sort((a, b) => a.deductedOn.localeCompare(b.deductedOn));
  const ticked = choices.filter((d) => picked.has(d.id));
  const tax = ticked.reduce((s, d) => s + deductionTax(d), 0);
  const interestDue = ticked.reduce((s, d) => s + lateDepositInterest(d.tds, d.deductedOn, f.depositedOn), 0);
  const errors = { bsr: bsrProblem(f.bsrCode), serial: serialProblem(f.challanSerial) };
  const save = async () => {
    setTried(true);
    if (!sectionCode) { toast.error("Choose the section"); return; }
    if (!ticked.length) { toast.error("Tick the deductions this challan pays"); return; }
    if (errors.bsr || errors.serial) { toast.error(errors.bsr ?? errors.serial!); return; }
    setBusy(true);
    try {
      await saveChallan(challan?.id ?? null, { sectionCode, ...f }, ticked.map((d) => d.id), byName);
      toast.success(`Challan ${f.challanSerial} saved: ${inr(tax + f.interest + f.fee + f.other)} paid`);
      onClose(); await onSaved();
    } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={challan ? "Edit challan" : "Record challan"} subtitle="From the bank receipt of the TDS payment (one row of the Challan sheet)" onClose={onClose} wide
      footer={<>
        <button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy} data-save-challan="">Save challan</button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
        <span className="ml-auto text-sm font-semibold text-navy" data-challan-total="">{`Total ${inr(tax + f.interest + f.fee + f.other)}`}</span>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Section*" wide><SectionSelect value={sectionCode} onChange={(v) => { setSection(v); setPicked(new Set()); }} /></Field>
      </div>
      <p className="mt-4 text-xs font-semibold text-charcoal">Deductions this challan pays*</p>
      {choices.length === 0 ? <p className="mt-1 text-sm text-slate">{sectionCode ? "No unpaid deductions of this section." : "Choose the section first."}</p> : (
        <ul className="mt-1 max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border" data-challan-deductions="">
          {choices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-navy" checked={picked.has(d.id)} aria-label={`Deduction ${people.get(d.deducteeId)?.name}`}
                onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })} />
              <span className="min-w-0 flex-1"><span className="font-semibold text-navy">{people.get(d.deducteeId)?.name}</span><span className="block text-xs text-slate">{`${dayText(d.deductedOn)} · ${inr(d.amountPaid)} at ${d.rate}%`}</span></span>
              <span className="font-semibold text-navy">{inr(deductionTax(d))}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <Field label="BSR code*" error={tried ? errors.bsr : null} hint="7 digits"><input inputMode="numeric" maxLength={7} className={cn(inputCls, "font-mono")} value={f.bsrCode} onChange={(e) => setF({ ...f, bsrCode: e.target.value.replace(/\D/g, "") })} aria-label="BSR code" /></Field>
        <Field label="Date deposited*"><input type="date" className={inputCls} value={f.depositedOn} onChange={(e) => setF({ ...f, depositedOn: e.target.value })} aria-label="Date deposited" /></Field>
        <Field label="Challan serial no.*" error={tried ? errors.serial : null} hint="5 digits, keep leading zeros"><input inputMode="numeric" maxLength={5} className={cn(inputCls, "font-mono")} value={f.challanSerial} onChange={(e) => setF({ ...f, challanSerial: e.target.value.replace(/\D/g, "") })} aria-label="Challan serial number" /></Field>
        <Field label="TDS + cess (from deductions)"><input className={cn(inputCls, "bg-ivory")} value={inr(tax)} readOnly aria-label="TDS total" /></Field>
        <Field label="Interest (₹)" hint={interestDue ? `Late: about ${inr(interestDue)} (1.5% a month)` : "Only when paid late"}>
          <div className="flex gap-1.5">
            <input type="number" min={0} className={inputCls} value={f.interest || ""} onChange={(e) => setF({ ...f, interest: Number(e.target.value) })} aria-label="Interest" />
            {interestDue > 0 && f.interest !== interestDue && <button type="button" className={cn(btnGhost, "shrink-0 px-2 text-xs")} onClick={() => setF({ ...f, interest: interestDue })}>Use</button>}
          </div>
        </Field>
        <Field label="Fee u/s 234E (₹)"><input type="number" min={0} className={inputCls} value={f.fee || ""} onChange={(e) => setF({ ...f, fee: Number(e.target.value) })} aria-label="Fee" /></Field>
        <Field label="Other (₹)"><input type="number" min={0} className={inputCls} value={f.other || ""} onChange={(e) => setF({ ...f, other: Number(e.target.value) })} aria-label="Other" /></Field>
        <Field label="Cheque / DD no."><input className={inputCls} value={f.chequeNo} onChange={(e) => setF({ ...f, chequeNo: e.target.value })} aria-label="Cheque number" /></Field>
        <Field label="Minor head">
          <select className={inputCls} value={f.minorHead} onChange={(e) => setF({ ...f, minorHead: e.target.value })} aria-label="Minor head">
            <option value="200">200 · TDS payable by taxpayer</option><option value="400">400 · Regular assessment</option>
          </select>
        </Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm text-charcoal">
        <input type="checkbox" className="h-4 w-4 accent-navy" checked={f.bookEntry} onChange={(e) => setF({ ...f, bookEntry: e.target.checked })} />Deposited by book entry (government deductors only)
      </label>
    </Modal>
  );
}

// ---------------- Deductees ----------------
function DeducteesTab({ book, fy, onNew, onEdit }: { book: TdsBook; fy: number; onNew: () => void; onEdit: (d: Deductee) => void }) {
  const [search, setSearch] = useState("");
  const from = quarterRange(fy, 1).from, to = quarterRange(fy, 4).to;
  const totals = new Map<string, { paid: number; tds: number }>();
  for (const d of book.deductions) {
    if (d.removedAt || d.paidOn < from || d.paidOn > to) continue;
    const t = totals.get(d.deducteeId) ?? { paid: 0, tds: 0 };
    t.paid += d.amountPaid; t.tds += deductionTax(d); totals.set(d.deducteeId, t);
  }
  const rows = book.deductees.filter((d) => !d.archivedAt && (!search.trim() || `${d.name} ${d.pan}`.toLowerCase().includes(search.trim().toLowerCase())));
  const paged = usePaged(rows, "tds-deductees", 50);
  return (
    <Panel title="Deductees" action={<button type="button" className={btnPrimary} onClick={onNew} data-new-deductee=""><Plus className="h-4 w-4" />New deductee</button>}>
      <div className="relative mb-3 w-full sm:w-64">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or PAN" aria-label="Search deductees" className={cn(inputCls, "h-8 pl-8 text-xs")} />
      </div>
      {rows.length === 0 ? <p className="text-sm text-slate">No deductees yet. Add the people and firms you deduct TDS from.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm" data-tds-deductees="">
            <thead className="text-[11px] uppercase tracking-wide text-slate">
              <tr><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">PAN</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Usual section</th><th className="py-2 pr-3 text-right">{`Paid FY ${fyLabel(fy)}`}</th><th className="py-2 pr-3 text-right">TDS</th><th className="py-2" /></tr>
            </thead>
            <tbody>
              {paged.rows.map((d) => (
                <tr key={d.id} className="border-t border-border">
                  <td className="py-2.5 pr-3"><span className="font-semibold text-navy">{d.name}</span>{d.source !== "manual" && <span className="ml-1.5 rounded bg-slate-100 px-1 text-[10px] font-semibold text-slate">{d.source === "partner" ? "Partner" : "Vendor"}</span>}</td>
                  <td className="py-2.5 pr-3 font-mono text-xs">{d.pan || <span className="font-sans text-danger">No PAN</span>}</td>
                  <td className="py-2.5 pr-3 text-xs">{`${d.deducteeCode} · ${DEDUCTEE_CODES.find((c) => c.code === d.deducteeCode)?.label ?? ""}`}</td>
                  <td className="py-2.5 pr-3 text-xs">{d.defaultSection ? sectionOf(d.defaultSection)?.nature ?? d.defaultSection : "—"}</td>
                  <td className="py-2.5 pr-3 text-right">{inr(totals.get(d.id)?.paid ?? 0)}</td>
                  <td className="py-2.5 pr-3 text-right font-semibold text-navy">{inr(totals.get(d.id)?.tds ?? 0)}</td>
                  <td className="py-2.5 text-right"><button type="button" aria-label="Edit deductee" onClick={() => onEdit(d)} className="rounded p-1.5 text-navy hover:bg-ivory"><Pencil className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paged.pager}
    </Panel>
  );
}

function DeducteeDialog({ book, deductee, onClose, onSaved }: { book: TdsBook; deductee: Deductee | null; onClose: () => void; onSaved: () => Promise<void> | void }) {
  const [f, setF] = useState<Omit<Deductee, "id" | "archivedAt">>(() => deductee ? { ...deductee } : {
    name: "", pan: "", deducteeCode: "01", address1: "", address2: "", stateCode: "15", pin: "", email: "", phone: "", defaultSection: "",
    certificateNo: "", certificateRate: null, source: "manual", sourceId: "",
  });
  const [codeTouched, setCodeTouched] = useState(Boolean(deductee));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const linked = new Set(book.deductees.filter((d) => !d.archivedAt && d.source !== "manual").map((d) => `${d.source}:${d.sourceId}`));
  const fromPerson = (key: string) => {
    const p = book.people.find((x) => `${x.kind}:${x.id}` === key);
    if (!p) return;
    const pan = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(p.pan) ? p.pan : "";
    setF((o) => ({ ...o, name: p.name, phone: p.phone, email: p.email, address1: p.address.slice(0, 75), pan: pan || o.pan, source: p.kind, sourceId: p.id,
      deducteeCode: pan && !codeTouched ? deducteeCodeFromPan(pan) ?? o.deducteeCode : o.deducteeCode,
      defaultSection: o.defaultSection || (p.kind === "partner" ? "393(1)-1(ii)" : "393(1)-8(ii)") }));
  };
  const setPan = (raw: string) => {
    const pan = cleanPan(raw);
    setF((o) => ({ ...o, pan, deducteeCode: !codeTouched && deducteeCodeFromPan(pan) ? deducteeCodeFromPan(pan)! : o.deducteeCode }));
  };
  const errors = { name: f.name.trim() ? null : "Enter the name", pan: panProblem(f.pan), pin: pinProblem(f.pin) };
  const save = async () => {
    setTried(true);
    const first = errors.name ?? errors.pan ?? errors.pin;
    if (first) { toast.error(first); return; }
    setBusy(true);
    try { await saveDeductee(deductee?.id ?? null, f); toast.success(`${f.name.trim()} saved`); onClose(); await onSaved(); }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={deductee ? "Edit deductee" : "New deductee"} subtitle="The person or firm tax is deducted from" onClose={onClose} wide
      footer={<><button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy} data-save-deductee="">Save</button><button type="button" className={btnGhost} onClick={onClose}>Cancel</button></>}>
      {!deductee && book.people.length > 0 && (
        <Field label="Fill from a channel partner or vendor" wide hint="Optional: name, phone and (from the GSTIN) PAN are filled in">
          <select className={inputCls} defaultValue="" onChange={(e) => fromPerson(e.target.value)} aria-label="Fill from">
            <option value="">Type the details yourself</option>
            {book.people.filter((p) => !linked.has(`${p.kind}:${p.id}`)).map((p) => <option key={`${p.kind}:${p.id}`} value={`${p.kind}:${p.id}`}>{`${p.kind === "partner" ? "Partner" : "Vendor"} · ${p.name}`}</option>)}
          </select>
        </Field>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Name*" error={tried ? errors.name : null} wide><input className={inputCls} maxLength={75} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Deductee name" /></Field>
        <Field label="PAN*" error={tried || f.pan.length >= 10 ? errors.pan : null} hint="No PAN: type PANNOTAVBL (tax at 20%)">
          <input className={cn(inputCls, "font-mono uppercase")} maxLength={10} value={f.pan} onChange={(e) => setPan(e.target.value)} aria-label="PAN" />
        </Field>
        <Field label="Deductee code*" hint="Filled from the 4th letter of the PAN">
          <select className={inputCls} value={f.deducteeCode} onChange={(e) => { setCodeTouched(true); setF({ ...f, deducteeCode: e.target.value }); }} aria-label="Deductee code">
            {DEDUCTEE_CODES.map((c) => <option key={c.code} value={c.code}>{`${c.code} · ${c.label}`}</option>)}
          </select>
        </Field>
        <Field label="Address 1"><input className={inputCls} maxLength={75} value={f.address1} onChange={(e) => setF({ ...f, address1: e.target.value })} aria-label="Address 1" /></Field>
        <Field label="Address 2"><input className={inputCls} maxLength={75} value={f.address2} onChange={(e) => setF({ ...f, address2: e.target.value })} aria-label="Address 2" /></Field>
        <Field label="State"><select className={inputCls} value={f.stateCode} onChange={(e) => setF({ ...f, stateCode: e.target.value })} aria-label="State"><option value="">—</option>{STATES.map((s) => <option key={s.code} value={s.code}>{`${s.code} - ${s.name}`}</option>)}</select></Field>
        <Field label="PIN code" error={tried ? errors.pin : null}><input inputMode="numeric" maxLength={6} className={inputCls} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} aria-label="PIN code" /></Field>
        <Field label="Usual section" wide><SectionSelect value={f.defaultSection} onChange={(v) => setF({ ...f, defaultSection: v })} /></Field>
        <Field label="Lower deduction certificate u/s 197"><input className={cn(inputCls, "uppercase")} value={f.certificateNo} onChange={(e) => setF({ ...f, certificateNo: e.target.value.toUpperCase() })} aria-label="Certificate number" /></Field>
        <Field label="Certificate rate (%)"><input type="number" min={0} max={100} step="0.01" className={inputCls} value={f.certificateRate ?? ""} onChange={(e) => setF({ ...f, certificateRate: e.target.value === "" ? null : Number(e.target.value) })} aria-label="Certificate rate" /></Field>
        <Field label="Phone"><input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Phone" /></Field>
        <Field label="Email"><input type="email" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-label="Email" /></Field>
      </div>
    </Modal>
  );
}

// ---------------- Company ----------------
function CompanyTab({ deductor, onSaved }: { deductor: Deductor; onSaved: () => Promise<void> | void }) {
  const [f, setF] = useState<Deductor>(deductor);
  const [busy, setBusy] = useState(false);
  const tanError = f.tan && !TAN_RE.test(f.tan) ? "TAN has 4 letters, 5 numbers, 1 letter (like BLRS12345A)" : null;
  const panError = f.pan ? panProblem(f.pan) : null;
  const save = async () => {
    if (!f.name.trim()) { toast.error("Enter the company name"); return; }
    if (!TAN_RE.test(f.tan)) { toast.error("TAN has 4 letters, 5 numbers, 1 letter (like BLRS12345A)"); return; }
    if (panError) { toast.error(panError); return; }
    setBusy(true);
    try { await saveDeductor({ ...f, name: f.name.trim() }); toast.success("Company details saved"); await onSaved(); }
    catch (error) { toast.error(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  return (
    <Panel title="Company & TAN" action={<button type="button" className={btnPrimary} onClick={() => void save()} disabled={busy} data-save-company=""><Building2 className="h-4 w-4" />Save</button>}>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
        <Field label="Company name (as with the income tax department)*" wide hint="Shown as Party Name on the Form 26Q sheet"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Company name" /></Field>
        <Field label="TAN*" error={tanError}><input className={cn(inputCls, "font-mono uppercase")} maxLength={10} value={f.tan} onChange={(e) => setF({ ...f, tan: cleanPan(e.target.value) })} aria-label="TAN" /></Field>
        <Field label="Company PAN" error={panError}><input className={cn(inputCls, "font-mono uppercase")} maxLength={10} value={f.pan} onChange={(e) => setF({ ...f, pan: cleanPan(e.target.value) })} aria-label="Company PAN" /></Field>
        <Field label="Address" wide><input className={inputCls} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} aria-label="Company address" /></Field>
        <Field label="Person responsible for deduction"><input className={inputCls} value={f.responsible} onChange={(e) => setF({ ...f, responsible: e.target.value })} aria-label="Person responsible" /></Field>
        <Field label="Phone"><input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} aria-label="Company phone" /></Field>
        <Field label="Email" wide><input type="email" className={inputCls} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} aria-label="Company email" /></Field>
      </div>
      <div className="mt-5 rounded-md border border-border bg-ivory/60 p-3 text-xs text-slate">
        <p className="font-semibold text-navy"><Users className="mr-1 inline h-3.5 w-3.5" />Due dates</p>
        <p className="mt-1">Pay TDS by the 7th of the next month (March: 30 April). Form 26Q: Q1 by 31 July, Q2 by 31 October, Q3 by 31 January, Q4 by 31 May. Late deposit: interest 1.5% a month or part. Late return: ₹200 a day (up to the TDS).</p>
      </div>
    </Panel>
  );
}

function RemoveDialog({ what, label, onClose, onConfirm }: { what: string; label: string; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Remove ${what}`} subtitle={label} onClose={onClose}
      footer={<>
        <button type="button" className="inline-flex items-center gap-1.5 rounded-md bg-danger px-3.5 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || reason.trim().length < 3}
          onClick={async () => { setBusy(true); try { await onConfirm(reason.trim()); } catch (error) { toast.error(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); } }} data-confirm-remove="">
          <Trash2 className="h-4 w-4" />Remove
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
      </>}>
      <p className="text-sm text-charcoal">{`The ${what} is kept in the records, marked removed with your reason.`}</p>
      <Field label="Reason*" wide><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: entered twice" aria-label="Reason for removing" autoFocus /></Field>
    </Modal>
  );
}

// ---------------- Reports ----------------
/** Client, 14 Dec 2026: "for tds we need reports in that format i gave for vendor wise etc." */
function ReportsTab({ book, fy, q }: { book: TdsBook; fy: number; q: Quarter }) {
  const [kind, setKind] = useState<TdsReportKind>("deductee");
  const [span, setSpan] = useState<"quarter" | "year" | "custom">("quarter");
  const [custom, setCustom] = useState<{ from: string; to: string }>(() => quarterRange(fy, q));
  const [deducteeId, setDeducteeId] = useState("");
  const [sectionCode, setSectionCode] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const range = span === "quarter" ? quarterRange(fy, q) : span === "year" ? { from: quarterRange(fy, 1).from, to: quarterRange(fy, 4).to } : custom;
  const periodText = span === "quarter" ? quarterLabel(fy, q) : span === "year" ? `FY ${fyLabel(fy)} (1 Apr ${fy} – 31 Mar ${fy + 1})` : `${dayText(range.from)} to ${dayText(range.to)}`;
  const slug = span === "quarter" ? `Q${q}-${fyLabel(fy)}` : span === "year" ? `FY-${fyLabel(fy)}` : `${range.from}-to-${range.to}`;
  const filter = { from: range.from, to: range.to, ...(deducteeId ? { deducteeId } : {}), ...(sectionCode ? { sectionCode } : {}) };
  const groups = useMemo(() => tdsReport(kind, filter, book), [kind, range.from, range.to, deducteeId, sectionCode, book]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = new Map(book.deductees.map((d) => [d.id, d]));
  const challans = new Map(book.challans.map((c) => [c.id, c]));
  const total = { count: groups.reduce((s, g) => s + g.count, 0), amount: groups.reduce((s, g) => s + g.amount, 0), tds: groups.reduce((s, g) => s + g.tds, 0),
    paid: groups.reduce((s, g) => s + g.paid, 0), unpaid: groups.reduce((s, g) => s + g.unpaid, 0) };
  const download = () => {
    if (!total.count) { toast.error("No deductions in this report"); return; }
    downloadXlsx(tdsReportFileName(kind, slug), tdsReportSheets(kind, filter, { deductor: book.deductor, challans: book.challans, deductions: book.deductions, deductees: book.deductees }, periodText));
    toast.success("TDS report downloaded");
  };
  const toggle = (key: string) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const keyHead = kind === "deductee" ? "Deductee" : kind === "section" ? "Section" : kind === "challan" ? "Challan" : "Month";
  return (
    <Panel title="TDS reports" action={<button type="button" className={btnPrimary} onClick={download} data-download-report=""><Download className="h-4 w-4" />Download Excel (CA format)</button>}>
      <div className="flex flex-wrap gap-1.5" data-report-kinds="">
        {REPORT_KINDS.map((k) => <button key={k.key} type="button" className={chip(kind === k.key)} onClick={() => { setKind(k.key); setOpen(new Set()); }} aria-pressed={kind === k.key}>{k.label}</button>)}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Period">
          <select className={inputCls} value={span} onChange={(e) => setSpan(e.target.value as typeof span)} aria-label="Report period">
            <option value="quarter">{quarterLabel(fy, q)}</option>
            <option value="year">{`Whole FY ${fyLabel(fy)}`}</option>
            <option value="custom">Choose dates</option>
          </select>
        </Field>
        {span === "custom" ? (
          <Field label="From – to">
            <div className="flex gap-1.5">
              <input type="date" className={inputCls} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="Report from" />
              <input type="date" className={inputCls} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="Report to" />
            </div>
          </Field>
        ) : <div className="hidden lg:block" />}
        <Field label="Deductee">
          <select className={inputCls} value={deducteeId} onChange={(e) => setDeducteeId(e.target.value)} aria-label="Report deductee">
            <option value="">All deductees</option>
            {book.deductees.filter((d) => !d.archivedAt).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
        <Field label="Section">
          <select className={inputCls} value={sectionCode} onChange={(e) => setSectionCode(e.target.value)} aria-label="Report section">
            <option value="">All sections</option>
            {TDS_SECTIONS.map((x) => <option key={x.code} value={x.code}>{sectionLabel(x.code)}</option>)}
          </select>
        </Field>
      </div>

      {groups.length === 0 ? <p className="mt-4 text-sm text-slate">{`No deductions for ${periodText}.`}</p> : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm" data-tds-report="">
            <thead className="text-[11px] uppercase tracking-wide text-slate">
              <tr><th className="py-2 pr-3">{keyHead}</th><th className="py-2 pr-3 text-right">Deductions</th><th className="py-2 pr-3 text-right">Amount paid</th><th className="py-2 pr-3 text-right">TDS</th><th className="py-2 pr-3 text-right">Paid by challan</th><th className="py-2 pr-3 text-right">Not paid yet</th></tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <ReportGroupRows key={g.key || "none"} open={open.has(g.key)} onToggle={() => toggle(g.key)} title={g.title} subtitle={g.subtitle}
                  count={g.count} amount={g.amount} tds={g.tds} paid={g.paid} unpaid={g.unpaid}>
                  {g.rows.map((d) => {
                    const c = d.challanId ? challans.get(d.challanId) : undefined;
                    return (
                      <tr key={d.id} className="bg-ivory/40 text-xs">
                        <td className="py-1.5 pr-3 pl-6">{`${dayText(d.paidOn)} · ${people.get(d.deducteeId)?.name ?? ""} · ${d.sectionCode}${d.referenceNo ? ` · ${d.referenceNo}` : ""}`}</td>
                        <td className="py-1.5 pr-3 text-right">{`${d.rate}%`}</td>
                        <td className="py-1.5 pr-3 text-right">{inr(d.amountPaid)}</td>
                        <td className="py-1.5 pr-3 text-right">{inr(deductionTax(d))}</td>
                        <td className="py-1.5 pr-3 text-right" colSpan={2}>{c ? `${c.bsrCode} · ${dayText(c.depositedOn)} · ${c.challanSerial}` : <span className="text-danger">Not paid yet</span>}</td>
                      </tr>
                    );
                  })}
                </ReportGroupRows>
              ))}
            </tbody>
            <tfoot><tr className="border-t-2 border-border font-bold text-navy">
              <td className="py-2.5 pr-3">Total</td><td className="py-2.5 pr-3 text-right">{total.count}</td><td className="py-2.5 pr-3 text-right">{inr(total.amount)}</td>
              <td className="py-2.5 pr-3 text-right">{inr(total.tds)}</td><td className="py-2.5 pr-3 text-right">{inr(total.paid)}</td>
              <td className={cn("py-2.5 pr-3 text-right", total.unpaid > 0 && "text-danger")}>{inr(total.unpaid)}</td>
            </tr></tfoot>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate">The Excel file has a Summary tab, then Annexure and Challan tabs in the same columns as the CA's Form 26Q sheet, grouped with a total after each group. Tap a line to see its deductions.</p>
    </Panel>
  );
}

function ReportGroupRows({ open, onToggle, title, subtitle, count, amount, tds, paid, unpaid, children }: {
  open: boolean; onToggle: () => void; title: string; subtitle: string; count: number; amount: number; tds: number; paid: number; unpaid: number; children: ReactNode;
}) {
  return (
    <>
      <tr className="cursor-pointer border-t border-border hover:bg-ivory/60" onClick={onToggle} data-report-group="">
        <td className="py-2.5 pr-3"><span className="font-semibold text-navy">{open ? "▾ " : "▸ "}{title}</span>{subtitle && <span className="block pl-3.5 text-xs text-slate">{subtitle}</span>}</td>
        <td className="py-2.5 pr-3 text-right">{count}</td>
        <td className="py-2.5 pr-3 text-right">{inr(amount)}</td>
        <td className="py-2.5 pr-3 text-right font-semibold text-navy">{inr(tds)}</td>
        <td className="py-2.5 pr-3 text-right text-emerald-700">{inr(paid)}</td>
        <td className={cn("py-2.5 pr-3 text-right", unpaid > 0 ? "font-semibold text-danger" : "text-slate")}>{inr(unpaid)}</td>
      </tr>
      {open && children}
    </>
  );
}
