import { useState } from "react";
import { toast } from "sonner";
import { Loader2, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/**
 * "Send invoice on WhatsApp" (owner, 7 Dec 2026: "After payment received invoice get in whatsapp to customer"): on a paid
 * order with its Zoho invoice, WhatsApp opens with the customer's number and a message holding the invoice link (Zoho's
 * secure link opens the invoice and its PDF without a login). Sent from the WhatsApp of whoever taps. For head office
 * (by order id) and the order's channel partner (by order number); the server checks both again.
 */
export function WhatsappInvoiceButton({ orderId, orderNo, size = "sm", className }: {
  orderId?: string;
  orderNo?: string;
  size?: "sm" | "default";
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const share = async () => {
    // Opened now, while the tap still counts (a browser blocks a window opened later); filled in when the link is ready.
    const win = typeof window !== "undefined" ? window.open("", "_blank") : null;
    setBusy(true); setLink("");
    try {
      const { shareInvoiceOnWhatsapp } = await import("@/lib/zoho-commerce.functions");
      const done = await shareInvoiceOnWhatsapp({ data: orderId ? { orderId } : { orderNo } });
      if (win && !win.closed) {
        win.opener = null;
        win.location.href = done.link;
      } else {
        setLink(done.link);
      }
      toast.success(`WhatsApp opened with invoice ${done.invoiceNumber}`, {
        description: (
          <span className="grid gap-0.5">
            <span>{done.phone ? "The customer's mobile number is filled in: press Send in WhatsApp." : "This order has no mobile number: choose the customer in WhatsApp."}</span>
            {done.sharedBefore && <span>{`Sent before: ${done.sharedBefore.detail}, ${when(done.sharedBefore.at)}.`}</span>}
          </span>
        ),
      });
    } catch (cause) {
      if (win && !win.closed) win.close();
      toast.error("Could not send the invoice on WhatsApp", { description: cause instanceof Error ? cause.message : "Check the internet and try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-2", className)}>
      <Button type="button" size={size} variant="outline" disabled={busy} onClick={() => void share()}
        className="border-emerald-300 bg-emerald-50 font-semibold text-emerald-800 hover:bg-emerald-100" data-whatsapp-invoice="">
        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <MessageCircle className="mr-1.5 h-3.5 w-3.5" />}
        {busy ? "Opening WhatsApp…" : "Send invoice on WhatsApp"}
      </Button>
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-emerald-800 underline">Open WhatsApp</a>
      )}
    </span>
  );
}
