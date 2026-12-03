import { useEffect, useState, type FormEvent } from "react";
import { BellRing, Check, MessageCircle } from "lucide-react";
import { useBranches, useShopperPin } from "@/lib/branches";
import { servingGodownOf } from "@/lib/godown-rules";
import { useApp } from "@/lib/store";
import { useSiteDetails } from "@/lib/site-details";
import { askOnWhatsappText, requestStockAlert, stockAlertProblem, stockAlertReply, whatsappLink } from "@/lib/stock-alerts";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/*
 * "Notify me when available" (client's list, 3 Dec 2026), on an out-of-stock product card, the product page, and a
 * category with nothing on sale. The shopper leaves a name and mobile and ticks that we may message them; the admin
 * sees it in Admin › Notify-me Requests and as a notification. Nothing is sent automatically yet. A WhatsApp link to
 * the business is offered for shoppers who would rather ask straight away.
 */

/** The godown whose prices the shopper sees (by PIN), so the admin knows where the request came from. */
function useShopperGodown() {
  const { branches } = useBranches();
  const { addresses } = useApp();
  const [chosenPin] = useShopperPin();
  const pin = chosenPin || ((addresses.find((address) => address.default) ?? addresses[0])?.pin ?? "");
  return servingGodownOf(branches, pin) ?? null;
}

type Target = { productId?: string | undefined; productName?: string | undefined; category: string };

export function NotifyMeButton({ target, variant = "card", className }: { target: Target; variant?: "card" | "page" | "block"; className?: string }) {
  const [open, setOpen] = useState(false);
  const label = "Notify me when available";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-md font-bold transition-colors",
          variant === "card" && "h-9 w-full border border-navy/25 bg-white px-2 text-[11px] text-navy hover:border-gold hover:bg-gold/10 sm:text-xs",
          variant === "page" && "h-11 flex-1 bg-navy px-5 text-sm text-white shadow-xs hover:bg-midnight",
          variant === "block" && "h-11 bg-navy px-5 text-sm text-white shadow-xs hover:bg-midnight",
          className,
        )}
      >
        <BellRing className={variant === "card" ? "h-3.5 w-3.5 shrink-0 text-gold" : "h-4 w-4 shrink-0 text-gold"} aria-hidden />
        <span className="truncate">{variant === "card" ? "Notify me" : label}</span>
      </button>
      {open && <NotifyMeDialog target={target} onClose={() => setOpen(false)} />}
    </>
  );
}

function NotifyMeDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const { user } = useApp();
  const godown = useShopperGodown();
  const site = useSiteDetails();
  const [name, setName] = useState(user?.role === "customer" ? user.name : "");
  const [phone, setPhone] = useState(user?.role === "customer" ? user.phone ?? "" : "");
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const what = target.productName || `${target.category} products`;
  const askLink = site.whatsapp ? whatsappLink(site.whatsapp, askOnWhatsappText(what)) : "";

  useEffect(() => { setProblem(null); }, [name, phone, consent]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const wrong = stockAlertProblem({ name, phone, consent });
    if (wrong) { setProblem(wrong); return; }
    setSending(true);
    try {
      const result = await requestStockAlert({
        productId: target.productId, productName: target.productName, category: target.category,
        branchId: godown?.id, branchName: godown?.name, name, phone, consent,
      });
      setDone(stockAlertReply(result, what));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not send. Please try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-navy">
            <BellRing className="h-5 w-5 text-gold" aria-hidden /> Notify me when available
          </DialogTitle>
          <DialogDescription className="text-left">
            {target.productName ? <span className="font-semibold text-navy">{target.productName}</span> : <>Anything in <span className="font-semibold text-navy">{target.category}</span></>}
            {godown ? <> at our {godown.city || godown.name} godown</> : null} is out of stock right now. Leave your number and we will let you know when it is back.
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-4">
            <p role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {done}
            </p>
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
              <span>Message me on WhatsApp or SMS at this number when it is back in stock. We use it for nothing else.</span>
            </label>
            {problem && <p role="alert" className="text-xs font-semibold text-danger">{problem}</p>}
            <button type="submit" disabled={sending} className="h-11 w-full rounded-md bg-gold text-sm font-bold text-midnight transition-colors hover:bg-gold-light disabled:opacity-60">
              {sending ? "Sending…" : "Notify me"}
            </button>
            {askLink && (
              <a href={askLink} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-800 hover:underline">
                <MessageCircle className="h-3.5 w-3.5" aria-hidden /> Or ask us now on WhatsApp
              </a>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
