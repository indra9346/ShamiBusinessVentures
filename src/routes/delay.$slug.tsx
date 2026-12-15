import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlarmClock, CalendarCheck, CalendarClock, CalendarDays, CircleAlert, IndianRupee, Truck } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";
import { delayBar, slugTitle, type DelayNoticeSnapshot } from "@/lib/delay-notice";
import { countDelayNoticeOpen, deviceName, readPublicDelayNotice, type PublicDelayNotice } from "@/lib/delay-notice-data";
import { pageHead } from "@/lib/seo";
import { cn } from "@/lib/utils";

/*
 * The delay notice a customer opens from WhatsApp (client, 14 Dec 2026): "if we send that link to that person, so he
 * can be able to see this complete page … by accessing those link any time any-ware … unexpairable … that link need
 * date and product name … and trackable". No sign-in: the page is read through public.delay_notice(slug), which gives
 * only the page head office made (the customer's own invoices, payments, dates and the delay; never the vendor, the
 * purchase price or our TDS). The open is counted once the page shows (a WhatsApp link preview does not run this code),
 * and not when head office opens its own link.
 */
export const Route = createFileRoute("/delay/$slug")({
  head: ({ params }) => {
    const t = slugTitle(params.slug);
    const title = t ? `Payment delay · ${t.product} · ${t.date} | Grain Bazar` : "Payment delay notice | Grain Bazar";
    const head = pageHead({
      title,
      description: t ? `Payment delay on invoice ${t.invoice} (${t.product}, ${t.date}): the dates, the days late and the loss from the delay.` : "Payment delay notice from Grain Bazar.",
      path: `/delay/${params.slug}`,
      noindex: true,
    });
    return { ...head, meta: head.meta.map((m) => ("name" in m && m.name === "robots" ? { name: "robots", content: "noindex, nofollow" } : m)) };
  },
  component: DelayNoticePage,
});

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const dmy = (d: string) => (isDay(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d || "—");
const rupees = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const istTime = (iso: string) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
};

function DelayNoticePage() {
  const { slug } = Route.useParams();
  const [state, setState] = useState<{ kind: "loading" } | { kind: "missing" } | { kind: "failed" } | { kind: "ready"; notice: PublicDelayNotice }>({ kind: "loading" });
  const counted = useRef(false);

  useEffect(() => {
    let live = true;
    readPublicDelayNotice(slug)
      .then((notice) => { if (live) setState(notice ? { kind: "ready", notice } : { kind: "missing" }); })
      .catch(() => { if (live) setState({ kind: "failed" }); });
    return () => { live = false; };
  }, [slug]);

  useEffect(() => {
    if (state.kind !== "ready" || !state.notice.active || counted.current) return;
    counted.current = true;
    void countDelayNoticeOpen(slug, deviceName()).catch(() => undefined);
  }, [state, slug]);

  return (
    <div className="min-h-screen bg-[#f6f4ee] text-slate-900" data-delay-page={slug}>
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <LogoMark className="h-9 w-9" />
          <div className="min-w-0">
            <p className="font-display text-lg font-bold leading-tight text-navy">Grain Bazar</p>
            <p className="truncate text-xs text-slate">Shami Business Ventures Private Limited</p>
          </div>
          <LanguageSwitcher className="ml-auto" compact />
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-5">
        {state.kind === "loading" && <p className="py-16 text-center text-slate" data-delay-loading>Opening the notice…</p>}
        {state.kind === "failed" && <Message title="The notice could not be opened just now" text="Please check the internet connection and open the link again." />}
        {state.kind === "missing" && <Message title="This link is not right" text="Please ask Grain Bazar for the link again." data="missing" />}
        {state.kind === "ready" && !state.notice.active && <Message title="This notice was withdrawn" text="Grain Bazar has taken this notice back. For any question, please call Grain Bazar." data="stopped" />}
        {state.kind === "ready" && state.notice.active && <Notice s={state.notice.snapshot} note={state.notice.note} />}
      </main>
    </div>
  );
}

function Message({ title, text, data }: { title: string; text: string; data?: string }) {
  return (
    <div className="rounded-lg border border-border bg-white p-6 text-center" data-delay-message={data ?? ""}>
      <CircleAlert className="mx-auto mb-2 h-8 w-8 text-amber-600" />
      <h1 className="text-lg font-bold text-navy">{title}</h1>
      <p className="mt-1 text-sm text-slate">{text}</p>
    </div>
  );
}

function Notice({ s, note }: { s: DelayNoticeSnapshot; note: string }) {
  const bar = delayBar(s);
  const first = s.invoices[0];
  return (
    <>
      <section className="rounded-lg border border-border bg-white p-4" data-delay-head>
        <p className="text-[11px] font-bold uppercase tracking-wide text-gold">Payment delay notice</p>
        <h1 className="mt-0.5 text-xl font-bold text-navy">{s.customer}</h1>
        <p className="mt-1 text-sm font-semibold text-slate-800">
          {s.product}{s.quantity ? ` · ${s.quantity.toLocaleString("en-IN")}` : ""} · Invoice {s.invoices.map((i) => i.number).join(", ")}{first ? ` dated ${dmy(first.date)}` : ""}
        </p>
      </section>

      <section className="rounded-lg border-2 border-red-200 bg-red-50 p-4" data-delay-loss>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-bold text-red-800"><AlarmClock className="h-4 w-4" />
              {s.stillDue ? `${s.daysLate} days late so far (as on ${dmy(s.asOf)})` : `Paid ${s.daysLate} days late`}
            </p>
            <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-red-900/70">Our loss from the delay</p>
          </div>
          <p className="text-3xl font-extrabold tabular-nums text-red-700" data-delay-amount>{rupees(s.delayCost)}</p>
        </div>
        {s.showWorking && s.perDay !== null && (
          <p className="mt-3 rounded-md bg-white/70 px-3 py-2 text-sm font-semibold text-slate-900" data-delay-working>
            {`Earning on this stock ${rupees(s.perDay)} a day × ${s.daysLate} days late = ${rupees(s.delayCost)}`}
          </p>
        )}
      </section>

      <section className="rounded-lg border border-border bg-white p-4" data-delay-days>
        <h2 className="mb-3 text-sm font-bold text-navy">The days</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Day icon={<Truck className="h-4 w-4" />} label="Start (stock date)" value={dmy(s.start)} />
          <Day icon={<CalendarClock className="h-4 w-4" />} label="Due date" value={dmy(s.due)} />
          <Day icon={<CalendarCheck className="h-4 w-4" />} label={s.stillDue ? "Still to pay" : "Paid in full"} value={s.stillDue ? rupees(s.balance) : dmy(s.end)} tone={s.stillDue ? "red" : undefined} />
          <Day icon={<CalendarDays className="h-4 w-4" />} label="Credit days" value={s.creditDays === null ? "—" : String(s.creditDays)} />
        </div>
        <div className="mt-4" aria-hidden>
          <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
            <div className="bg-emerald-500" style={{ width: `${bar.credit}%` }} />
            <div className="bg-red-500" style={{ width: `${bar.late}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[11px] font-semibold">
            <span className="text-emerald-700">{s.creditDays ?? 0} credit days</span>
            <span className="text-red-700">{s.daysLate} days late</span>
          </div>
        </div>
        <p className="mt-3 text-sm text-slate-800" data-delay-taken>
          {s.daysTaken === null ? "" : s.stillDue
            ? `${s.daysTaken} days since the start so far − ${s.creditDays ?? 0} credit days = ${s.daysLate} days late.`
            : `${s.daysTaken} days taken − ${s.creditDays ?? 0} credit days = ${s.daysLate} days late.`}
        </p>
      </section>

      <section className="rounded-lg border border-border bg-white p-4" data-delay-invoices>
        <h2 className="mb-2 text-sm font-bold text-navy">Invoice</h2>
        <div className="space-y-2">
          {s.invoices.map((i) => (
            <div key={i.number} className="rounded-md border border-border p-3" data-delay-invoice={i.number}>
              <p className="font-bold text-slate-900">{i.number}{i.salesOrder ? <span className="ml-2 text-xs font-medium text-slate">{i.salesOrder}</span> : null}</p>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-5">
                <Fact label="Date" value={dmy(i.date)} />
                <Fact label="Due" value={dmy(i.dueDate)} />
                <Fact label="Amount" value={rupees(i.amount)} />
                <Fact label="TDS" value={rupees(i.tds)} />
                <Fact label="Still due" value={rupees(i.balance)} tone={i.balance > 0.5 ? "red" : undefined} />
              </dl>
            </div>
          ))}
        </div>
        <h2 className="mb-1 mt-4 text-sm font-bold text-navy">Payments received</h2>
        {s.receipts.length ? (
          <ul className="space-y-1 text-sm" data-delay-receipts>
            {s.receipts.map((p, k) => (
              <li key={`${p.number}-${k}`} className="flex flex-wrap justify-between gap-x-3 border-t border-border pt-1">
                <span className="font-semibold">{dmy(p.date)} · {p.number}{p.mode ? ` · ${p.mode}` : ""}{p.reference ? ` · Ref ${p.reference}` : ""}</span>
                <span className="font-bold tabular-nums">{rupees(p.amount)}{p.tds ? ` + TDS ${rupees(p.tds)}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate">None yet</p>}
        <p className="mt-3 flex items-center gap-1.5 rounded bg-slate-50 px-2 py-1.5 text-sm font-semibold tabular-nums">
          <IndianRupee className="h-3.5 w-3.5 text-slate" />
          {`${rupees(s.invoiceTotal)} − TDS ${rupees(s.customerTds)} = ${rupees(s.invoiceTotal - s.customerTds)} · received ${rupees(s.received)}${s.balance > 0.5 ? ` · still due ${rupees(s.balance)}` : ""}`}
        </p>
      </section>

      {note && (
        <section className="rounded-lg border border-amber-200 bg-amber-50 p-4" data-delay-note-text>
          <h2 className="mb-1 text-sm font-bold text-amber-900">Note from Grain Bazar</h2>
          <p className="whitespace-pre-wrap text-sm text-slate-900">{note}</p>
        </section>
      )}

      <p className="pb-6 text-center text-xs text-slate">
        {`${s.seller} · page made ${istTime(s.madeAt)}`}
      </p>
    </>
  );
}

function Fact({ label, value, tone }: { label: string; value: string; tone?: "red" | undefined }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate">{label}</dt>
      <dd className={cn("font-bold tabular-nums", tone === "red" ? "text-red-700" : "text-slate-900")}>{value}</dd>
    </div>
  );
}

function Day({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone?: "red" | undefined }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate">{icon}{label}</p>
      <p className={cn("mt-0.5 text-base font-bold tabular-nums", tone === "red" ? "text-red-700" : "text-slate-900")}>{value}</p>
    </div>
  );
}
