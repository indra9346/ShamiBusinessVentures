import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Bell, Check } from "lucide-react";
import { useBranches, useShopperPin } from "@/lib/branches";
import { servingGodownOf } from "@/lib/godown-rules";
import { useApp } from "@/lib/store";
import {
  indianMobileOf, priceAlertSignupProblem, priceAlertSignupReply, rememberDevicePriceAlerts, setMyPriceAlerts, subscribeToPriceAlerts, type MyPriceAlerts,
} from "@/lib/price-alerts";
import { useMyPriceAlerts } from "@/hooks/use-my-price-alerts";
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
 * 29 Dec 2026 (reviewer: "If they have subscribed already then show that name and number is edit mode ... change the icon
 * like a tick on WhatsApp instead of bell"): the name and number come from the account and can be changed; someone who
 * already gets the messages sees a tick, and the form opens with what they gave. An account has one number.
 */
export function PriceAlertsSignup({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const { user } = useApp();
  // A guest checkout session is not an account: this browser remembers instead.
  const accountKey = user && !user.guest ? user.id ?? user.email ?? user.phone ?? "" : "";
  const mine = useMyPriceAlerts(accountKey);
  const on = mine?.subscribed === true;
  const label = on ? "You get price updates on WhatsApp. Edit" : "Get price updates on WhatsApp";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
        data-price-alerts={on ? "on" : "off"}
        className={cn("relative grid h-10 w-10 shrink-0 place-items-center rounded-full border border-emerald-200 bg-emerald-50 text-[#128C7E] transition-colors hover:bg-emerald-100", className)}
      >
        <WhatsAppMark className="h-5 w-5" />
        <span className={cn("absolute -top-0.5 -right-0.5 grid h-[18px] w-[18px] place-items-center rounded-full ring-2 ring-white", on ? "bg-emerald-600 text-white" : "bg-gold text-midnight")} aria-hidden="true">
          {on ? <Check className="h-3 w-3" strokeWidth={3.5} /> : <Bell className="h-2.5 w-2.5 fill-midnight" />}
        </span>
      </button>
      {open && <PriceAlertsDialog mine={mine} signedIn={accountKey !== ""} onClose={() => setOpen(false)} />}
    </>
  );
}

function PriceAlertsDialog({ mine, signedIn, onClose }: { mine: MyPriceAlerts | null; signedIn: boolean; onClose: () => void }) {
  const { user, addresses } = useApp();
  const { branches } = useBranches();
  const [chosenPin] = useShopperPin();
  const pin = chosenPin || ((addresses.find((address) => address.default) ?? addresses[0])?.pin ?? "");
  const godown = servingGodownOf(branches, pin) ?? null;
  // What they gave before, else the account's name and mobile. Typing wins over a late answer.
  const fromAccount = user?.role === "customer" ? { name: user.name, phone: indianMobileOf(user.phone ?? "") || (user.phone ?? "") } : { name: "", phone: "" };
  const [typedName, setName] = useState<string | null>(null);
  const [typedPhone, setPhone] = useState<string | null>(null);
  const name = typedName ?? (mine?.name || fromAccount.name);
  const phone = typedPhone ?? (mine?.phone || fromAccount.phone);
  // Kept as it was when the form opened, so the words don't change under the finger while saving.
  const [wasOn, setWasOn] = useState(mine?.subscribed === true);
  useEffect(() => { if (mine?.subscribed && typedName === null && typedPhone === null) setWasOn(true); }, [mine, typedName, typedPhone]);
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => { setProblem(null); }, [name, phone, consent]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = priceAlertSignupProblem({ name, phone, consent: consent || wasOn });
    if (wrong) { setProblem(wrong); return; }
    setSending(true);
    try {
      if (signedIn) {
        await setMyPriceAlerts(true, phone, godown?.id ?? null, name);
        setDone(wasOn ? "Saved. Your price updates now come to this number." : priceAlertSignupReply("subscribed"));
      } else {
        const reply = await subscribeToPriceAlerts({ name, phone, branchId: godown?.id ?? null, consent: consent || wasOn });
        rememberDevicePriceAlerts(name, phone);
        setDone(priceAlertSignupReply(reply));
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not save. Please try again.");
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    setSending(true);
    try {
      await setMyPriceAlerts(false, phone, null);
      toast.success("Price updates stopped");
      onClose();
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
          <form onSubmit={send} className="space-y-3" noValidate data-price-alerts-form={wasOn ? "edit" : "new"}>
            {wasOn && (
              <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs font-semibold text-emerald-900">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> You already get price updates. Change your name or number here.
              </p>
            )}
            <label className="block text-xs font-semibold text-navy">
              Your name
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} className="mt-1 h-11" />
            </label>
            <label className="block text-xs font-semibold text-navy">
              Mobile number (WhatsApp)
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" maxLength={16} placeholder="10-digit mobile" className="mt-1 h-11" />
            </label>
            {!wasOn && <label className="flex items-start gap-2 text-xs text-charcoal">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#1f4d3a]" />
              <span>Send me Grain Bazar price updates on WhatsApp at this number. I can reply STOP at any time.</span>
            </label>}
            {wasOn && !signedIn && <p className="text-xs text-slate">To stop the messages to a number, reply STOP from it.</p>}
            {problem && <p role="alert" className="text-xs font-semibold text-danger">{problem}</p>}
            <button type="submit" disabled={sending} className="h-11 w-full rounded-md bg-emerald-600 text-sm font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60">
              {sending ? "Saving…" : wasOn ? "Save changes" : "Send me price updates"}
            </button>
            {wasOn && signedIn && (
              <button type="button" onClick={() => void stop()} disabled={sending} className="h-9 w-full text-xs font-semibold text-slate underline hover:text-danger disabled:opacity-60">Stop price updates</button>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
