import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AtSign, Check, CircleHelp, Copy, IndianRupee, ReceiptText, Smartphone, XCircle, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { inrShop } from "@/lib/data";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { normaliseUtr, pasteSafeAmount, rupeesAndPaise, utrFromText, utrProblem, type UpiSubmission } from "@/lib/upi-pay";
import { sendUtrForOrder, submitUpiPayment } from "@/lib/upi-store";
import { ConfirmUtr } from "@/components/site/ConfirmUtr";
import { UpiMarksRow } from "@/components/site/UpiMarks";
import { cn } from "@/lib/utils";

/** Copies text, also where the browser has no clipboard API (an older phone browser, or a page not on https). */
export async function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* falls back below */ }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  } catch {
    return false;
  }
}

/**
 * Added 11 Nov 2026 (owner): pay from your own UPI app by our UPI ID, when the QR or the app buttons do not work (a UPI
 * app can refuse a payment link with its "risk policy" message; no money is taken then). Copy the UPI ID, pay the exact
 * amount in any UPI app with "Pay to UPI ID", come back and enter the UTR. Copying keeps a waiting checkout 10 more
 * minutes, once, like coming back from a UPI app (extend_my_payment_hold).
 * 18 Dec 2026 (client): the box shows only what to copy, with icons; the steps are behind "How to pay?" (HowToPayUpi).
 */
export function UpiIdPay({ orderNo, vpa, payeeName, amount, keepCheckout = true, onKept, className, primary = false }: {
  orderNo: string; vpa: string; payeeName: string; amount: number; keepCheckout?: boolean;
  onKept?: (holdUntil: string) => void; className?: string;
  /**
   * 23 Nov 2026 (owner, PhonePe "Your payment is declined for security reasons" on a ₹98.04 app-button payment): UPI
   * apps can refuse a website's payment link at any amount, while Pay to UPI ID is never refused and has no ₹2,000
   * gallery limit. So it is the main way to pay, for every amount; the QR and the app buttons are extras.
   */
  primary?: boolean;
}) {
  const [copied, setCopied] = useState<"id" | "amount" | null>(null);
  // Only an amount that survives a UPI app keeping just the digits of a paste is copied (pasteSafeAmount): ₹98.04 is typed.
  const amountText = pasteSafeAmount(amount);
  const copy = async (what: "id" | "amount") => {
    if (what === "amount" && amountText === null) return;
    const ok = await copyText(what === "id" ? vpa : amountText ?? "");
    if (!ok) { toast.error("Could not copy. Please type it in your UPI app."); return; }
    setCopied(what);
    toast.success(what === "id" ? "UPI ID copied" : "Amount copied");
    if (what === "id" && keepCheckout && !STATIC_DATA_MODE) {
      void supabase.rpc("extend_my_payment_hold", { _order_no: orderNo }).then(({ data }) => { if (data) onKept?.(data); });
    }
  };
  const button = (what: "id" | "amount", label: string) => (
    <button type="button" onClick={() => void copy(what)} aria-label={label}
      className={cn("inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs font-bold transition-colors",
        copied === what ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-navy bg-white text-navy hover:bg-navy hover:text-white")}>
      {copied === what ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied === what ? "Copied" : "Copy"}
    </button>
  );
  return (
    <div className={cn("overflow-hidden rounded-lg bg-white", primary ? "border-2 border-gold" : "border border-gold/40", className)} data-upi-id-pay="">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 bg-ivory px-3 py-2">
        <p className="text-sm font-bold text-navy">Pay with any UPI app</p>
        <UpiMarksRow />
      </div>
      <PayRow icon={AtSign} label="UPI ID" note={payeeName} action={button("id", "Copy UPI ID")}>{vpa}</PayRow>
      <PayRow icon={IndianRupee} label="Exact amount" action={amountText !== null && button("amount", "Copy amount")}>{inrShop(amount)}</PayRow>
      {amountText === null && (
        <p className="bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">{`Type ${inrShop(amount)} yourself, with the point. Do not paste it.`}</p>
      )}
      <HowToPayUpi payeeName={payeeName} amount={amount} />
    </div>
  );
}

/** One line of the UPI box: an icon for what it is, the value in large letters, and its Copy button. */
function PayRow({ icon: Icon, label, note, action, children }: { icon: LucideIcon; label: string; note?: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t border-border/70 px-3 py-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy text-gold"><Icon className="h-4 w-4" aria-hidden /></span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[11px] text-slate">{label}</span>
        <span className="block text-base font-bold break-all text-navy" data-no-translate>{children}</span>
        {note && <span className="block text-[11px] text-slate" data-no-translate>{note}</span>}
      </span>
      {action}
    </div>
  );
}

/**
 * The full instructions, one tap away (client, 18 Dec 2026: "too much of information to read. Keep it simple … For more
 * instructions use a link or button for a pop up"). The pay box itself only shows what to copy.
 */
export function HowToPayUpi({ payeeName, amount }: { payeeName: string; amount: number }) {
  const split = rupeesAndPaise(amount);
  const steps: { icon: LucideIcon; text: string }[] = [
    { icon: Copy, text: "Copy our UPI ID." },
    { icon: Smartphone, text: `Open any UPI app (Google Pay, PhonePe, Paytm, BHIM…), choose Pay to UPI ID and paste it. Check that the name shows ${payeeName}.` },
    { icon: IndianRupee, text: `Pay exactly ${inrShop(amount)}.` },
    { icon: ReceiptText, text: "Come back here and enter the 12-digit UPI Ref No. (UTR). It is on the receipt in your UPI app, also called UPI transaction ID." },
  ];
  return (
    <Dialog>
      <DialogTrigger className="flex h-10 w-full items-center justify-center gap-1.5 border-t border-border/70 text-xs font-bold text-navy underline-offset-2 hover:text-gold hover:underline">
        <CircleHelp className="h-4 w-4 text-gold" aria-hidden /> How to pay?
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-md gap-3 overflow-y-auto rounded-xl bg-white p-5">
        <DialogHeader className="text-left">
          <DialogTitle className="text-navy">How to pay by UPI</DialogTitle>
          <DialogDescription>Your order is placed when our team sees the payment in our bank.</DialogDescription>
        </DialogHeader>
        <ol className="space-y-3">
          {steps.map(({ icon: Icon, text }, i) => (
            <li key={i} className="flex items-start gap-3 text-sm text-charcoal">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy text-gold"><Icon className="h-4 w-4" aria-hidden /></span>
              <span className="min-w-0 pt-1.5">{text}</span>
            </li>
          ))}
        </ol>
        {pasteSafeAmount(amount) === null && (
          <p className="rounded-md bg-amber-50 p-2.5 text-xs font-semibold text-amber-900">
            {`Type it yourself with the point: ${split.rupees} rupees ${split.paise} paise. Do not paste it: some UPI apps, such as PhonePe, drop the point and ask for ${inrShop(split.rupees * 100 + split.paise)}. Check your app shows ${inrShop(amount)} before you pay.`}
          </p>
        )}
        <p className="rounded-md bg-ivory p-2.5 text-xs text-slate">If your UPI app says the payment failed or was declined, no money was taken. Try paying this way, or with another UPI app.</p>
      </DialogContent>
    </Dialog>
  );
}

/** The UTR box for a UPI payment: typed or pasted (the whole receipt text works); the order is placed once our team confirms it. */
export function UpiUtrForm({ orderNo, amount, customer, submission, label = "Paid? Enter the 12-digit UPI Ref No. (UTR)", onSent }: {
  orderNo: string; amount: number; customer: string; submission?: UpiSubmission | undefined; label?: string;
  /** Told the UTR the moment it is accepted, so the page can say "Your order has been placed" at once (23 Nov 2026). */
  onSent?: (utr: string) => void;
}) {
  const [utr, setUtr] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  // The UTR waiting for "Yes, send it" (client, 21 Dec 2026).
  const [asking, setAsking] = useState("");
  const ask = () => {
    // Typed or pasted with words around it: the UTR is picked out when it is certain.
    const typed = utrFromText(utr) ?? utr;
    const problem = utrProblem(typed);
    if (problem) { setError(problem); return; }
    setAsking(normaliseUtr(typed));
  };
  const send = async (sent: string) => {
    setSending(true);
    try {
      await submitUpiPayment({ orderNo, amount, utr: sent, customer });
      setError("");
      setUtr("");
      onSent?.(sent);
      toast.success("Your order has been placed", { description: `UTR received for ${orderNo}. We are confirming the payment with our bank; you will get a notification.`, duration: 10000 });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the UTR");
    } finally {
      setSending(false);
      setAsking("");
    }
  };
  return (
    <>
      {submission?.status === "rejected" && (
        <p className="mb-2 flex items-start gap-2 rounded-md bg-red-50 p-2 text-xs text-red-800">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> UTR {submission.utr} could not be matched{submission.note ? `: ${submission.note}` : ""}.
        </p>
      )}
      <label className="flex items-center gap-1.5 text-sm font-semibold text-navy" htmlFor={`utr-${orderNo}`}><ReceiptText className="h-4 w-4 shrink-0 text-gold" aria-hidden /> {label}</label>
      {asking ? <div className="mt-1.5"><ConfirmUtr utr={asking} busy={sending} onEdit={() => setAsking("")} onSend={() => void send(asking)} /></div> : (
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input id={`utr-${orderNo}`} inputMode="numeric" autoComplete="off" maxLength={300} placeholder="e.g. 612345678901" value={utr}
          onChange={(e) => { setUtr(e.target.value); setError(""); }}
          // The whole "Share receipt" text of PhonePe, Google Pay or Paytm can be pasted: the UTR is picked out of it.
          onPaste={(e) => {
            const found = utrFromText(e.clipboardData.getData("text"));
            if (found) { e.preventDefault(); setUtr(found); setError(""); }
          }}
          className="h-11 min-w-0 flex-1 rounded-md border border-input bg-white px-3 font-mono text-base tracking-wider sm:text-sm" />
        <button type="button" disabled={sending} onClick={ask} className="h-11 rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-60">Send UTR</button>
      </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">{error}</p>}
    </>
  );
}

const SEND_METHODS = ["UPI", "NEFT", "RTGS", "IMPS"] as const;

/**
 * Added 12 Nov 2026 (owner): a UTR for a checkout, from the customer after its time ran out ("paid already"), or from
 * the godown's channel partner for a customer. It only waits for an admin's check against the bank (submit_utr_for_order):
 * nothing is confirmed by sending it. A checkout that ended is placed again only when the admin finds the money.
 */
export function SendUtrForm({ orderNo, defaultMethod = "UPI", title, help, onSent, className, forCustomer = false }: {
  orderNo: string; defaultMethod?: string; title: string; help: string; onSent?: () => void; className?: string;
  /** Sent by a channel partner for a customer: the customer's two corrections are not theirs. */
  forCustomer?: boolean;
}) {
  const start = (SEND_METHODS as readonly string[]).includes(defaultMethod) ? defaultMethod : "UPI";
  const [method, setMethod] = useState(start);
  const [utr, setUtr] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState("");
  const ask = () => {
    const typed = method === "UPI" ? utrFromText(utr) ?? utr : utr;
    const clean = typed.replace(/\s+/g, "").toUpperCase();
    if (method === "UPI" ? !/^\d{12}$/.test(clean) : !/^[0-9A-Z]{12,22}$/.test(clean)) {
      setError(method === "UPI" ? "The UTR has 12 digits" : "Enter the UTR from the bank: 12 to 22 letters and numbers");
      return;
    }
    setAsking(clean);
  };
  const send = async (clean: string) => {
    setSending(true);
    try {
      await sendUtrForOrder(orderNo, clean, method);
      setError("");
      setUtr("");
      toast.success("UTR sent", { description: "We check it with our bank. If the money came, the order is placed and you are told." });
      onSent?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not send the UTR");
    } finally {
      setSending(false);
      setAsking("");
    }
  };
  return (
    <div className={cn("rounded-md border border-border bg-white p-3", className)}>
      <p className="text-sm font-bold text-navy">{title}</p>
      <p className="mt-0.5 text-xs text-slate">{help}</p>
      {asking ? <div className="mt-2"><ConfirmUtr utr={asking} busy={sending} limited={!forCustomer} onEdit={() => setAsking("")} onSend={() => void send(asking)} /></div> : (<>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="How it was paid">
        {SEND_METHODS.map((option) => (
          <button key={option} type="button" aria-pressed={method === option} onClick={() => { setMethod(option); setError(""); }}
            className={cn("rounded-md border px-2.5 py-1 text-xs font-bold", method === option ? "border-navy bg-navy text-white" : "border-border bg-white text-navy hover:border-navy")}>
            {option}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <input aria-label="UTR" inputMode={method === "UPI" ? "numeric" : "text"} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={300}
          placeholder={method === "UPI" ? "e.g. 612345678901" : "e.g. HDFCN52026111212345"} value={utr}
          onChange={(e) => { setUtr(e.target.value); setError(""); }}
          onPaste={(e) => {
            if (method !== "UPI") return;
            const found = utrFromText(e.clipboardData.getData("text"));
            if (found) { e.preventDefault(); setUtr(found); setError(""); }
          }}
          className="h-10 min-w-0 flex-1 rounded-md border border-input bg-white px-3 font-mono text-sm uppercase tracking-wider placeholder:normal-case placeholder:tracking-normal" />
        <button type="button" disabled={sending} onClick={ask} className="h-10 rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-60">Send UTR</button>
      </div>
      </>)}
      {error && <p role="alert" className="mt-1.5 text-xs font-semibold text-danger">{error}</p>}
    </div>
  );
}
