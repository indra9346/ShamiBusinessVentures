import { useEffect, useState, type FormEvent } from "react";
import { Bell, Check } from "lucide-react";
import { useBranches, useShopperPin } from "@/lib/branches";
import { servingGodownOf } from "@/lib/godown-rules";
import { useApp } from "@/lib/store";
import { priceAlertSignupProblem, priceAlertSignupReply, subscribeToPriceAlerts } from "@/lib/price-alerts";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { JoinWhatsappGroup } from "@/components/site/JoinWhatsappGroup";
import { WhatsAppMark } from "@/components/site/WhatsAppMark";
import { cn } from "@/lib/utils";

/*
 * "Get price updates on WhatsApp" (client, 5 Dec 2026: "If price update in app get notification on whatsapp"), on the
 * product page. The shopper leaves a name and a mobile and ticks that we may send price messages; the admin sees them
 * in Admin › Price Alerts and shares each price change with them. Signed-in customers can also switch it in their
 * account settings. Anyone can reply STOP.
 * 18 Dec 2026 (client: "use some better way and place to have this. Try icons"): a round WhatsApp button with a small
 * bell beside the price, instead of a line of text under it.
 */
export function PriceAlertsSignup({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Get price updates on WhatsApp"
        title="Get price updates on WhatsApp"
        className={cn("relative grid h-10 w-10 shrink-0 place-items-center rounded-full border border-emerald-200 bg-emerald-50 text-[#128C7E] transition-colors hover:bg-emerald-100", className)}
      >
        <WhatsAppMark className="h-5 w-5" />
        <span className="absolute -top-0.5 -right-0.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-gold text-midnight ring-2 ring-white" aria-hidden="true">
          <Bell className="h-2.5 w-2.5 fill-midnight" />
        </span>
      </button>
      {open && <PriceAlertsDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function PriceAlertsDialog({ onClose }: { onClose: () => void }) {
  const { user, addresses } = useApp();
  const { branches } = useBranches();
  const [chosenPin] = useShopperPin();
  const pin = chosenPin || ((addresses.find((address) => address.default) ?? addresses[0])?.pin ?? "");
  const godown = servingGodownOf(branches, pin) ?? null;
  const [name, setName] = useState(user?.role === "customer" ? user.name : "");
  const [phone, setPhone] = useState(user?.role === "customer" ? user.phone ?? "" : "");
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => { setProblem(null); }, [name, phone, consent]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = priceAlertSignupProblem({ name, phone, consent });
    if (wrong) { setProblem(wrong); return; }
    setSending(true);
    try {
      setDone(priceAlertSignupReply(await subscribeToPriceAlerts({ name, phone, branchId: godown?.id ?? null, consent })));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not save. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-navy">
            <WhatsAppMark className="h-5 w-5 text-[#128C7E]" /> Price updates on WhatsApp
          </DialogTitle>
          <DialogDescription className="text-left">
            {godown
              ? `We will send you a WhatsApp message when our prices change at our ${godown.city || godown.name} godown. No other messages.`
              : "We will send you a WhatsApp message when our prices change. No other messages."}
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-4">
            <p role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {done}
            </p>
            <JoinWhatsappGroup />
            <button type="button" onClick={onClose} className="h-10 w-full rounded-md bg-navy text-sm font-bold text-white hover:bg-midnight">Done</button>
          </div>
        ) : (
          <form onSubmit={send} className="space-y-3" noValidate>
            <label className="block text-xs font-semibold text-navy">
              Your name
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} className="mt-1 h-11" />
            </label>
            <label className="block text-xs font-semibold text-navy">
              Mobile number (WhatsApp)
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" maxLength={16} placeholder="10-digit mobile" className="mt-1 h-11" />
            </label>
            <label className="flex items-start gap-2 text-xs text-charcoal">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#1f4d3a]" />
              <span>Send me Grain Bazar price updates on WhatsApp at this number. I can reply STOP at any time.</span>
            </label>
            {problem && <p role="alert" className="text-xs font-semibold text-danger">{problem}</p>}
            <button type="submit" disabled={sending} className="h-11 w-full rounded-md bg-emerald-600 text-sm font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60">
              {sending ? "Saving…" : "Send me price updates"}
            </button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
