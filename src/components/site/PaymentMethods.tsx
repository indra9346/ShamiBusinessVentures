import { Landmark, ShieldCheck, Smartphone } from "lucide-react";
import { RTGS_FROM, UPI_BELOW } from "@/lib/payment-rules";
import { cn } from "@/lib/utils";

/*
 * "Payment gateway should be mentioned on the page" (client's list, 3 Dec 2026). What is live today: no card gateway;
 * customers pay by UPI or bank transfer (NEFT / RTGS) straight into the company's current account, by order value
 * (src/lib/payment-rules.ts), and the order is confirmed once the payment is matched with the bank. Shown in the
 * footer of every page, on the product page and in the cart. If a gateway is switched on later, change it here.
 */
const lakh = (amount: number) => `₹${(amount / 100_000).toLocaleString("en-IN")} lakh`;

export const PAYMENT_METHOD_LINES = [
  { icon: Smartphone, title: "UPI", text: `Google Pay, PhonePe, Paytm, BHIM or any UPI app, for orders below ${lakh(UPI_BELOW)}` },
  { icon: Landmark, title: "NEFT / RTGS", text: `Bank transfer for any amount; RTGS from ${lakh(RTGS_FROM)}` },
  { icon: ShieldCheck, title: "Paid to us directly", text: "Into Shami Business Ventures Pvt. Ltd.'s current account. We never ask for card details or your UPI PIN on this site." },
] as const;

/** The UPI / NEFT / RTGS marks as small text badges (no third-party logos). */
function MethodBadges({ dark }: { dark?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {["UPI", "NEFT", "RTGS"].map((label) => (
        <span
          key={label}
          className={cn(
            "rounded border px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider",
            dark ? "border-white/30 bg-white/10 text-white" : "border-navy/20 bg-white text-navy",
          )}
        >
          {label}
        </span>
      ))}
    </span>
  );
}

/** "Secure payments" box for the cart and the product page. */
export function PaymentMethodsCard({ className }: { className?: string }) {
  return (
    <section aria-label="How you can pay" className={cn("rounded-lg border border-border bg-ivory/70 p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wide text-navy">How you pay</h2>
        <MethodBadges />
      </div>
      <ul className="mt-3 space-y-2">
        {PAYMENT_METHOD_LINES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex items-start gap-2 text-xs text-charcoal">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
            <span><span className="font-semibold text-navy">{title}:</span> {text}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-slate">Your order is confirmed once we match your payment with the bank.</p>
    </section>
  );
}

/** One line for the footer of every page. */
export function PaymentMethodsFooterLine() {
  return (
    <div className="flex flex-col gap-2 text-xs text-white/80 sm:flex-row sm:items-center sm:gap-3">
      <span className="font-semibold text-white">We accept</span>
      <MethodBadges dark />
      <span>Paid directly to Shami Business Ventures Pvt. Ltd. (UPI below {lakh(UPI_BELOW)}; NEFT any amount; RTGS from {lakh(RTGS_FROM)}).</span>
    </div>
  );
}
