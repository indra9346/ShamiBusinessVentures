import { Button } from "@/components/ui/button";

/** "123456789012" as "1234 5678 9012": easier to compare with the bank's or UPI app's receipt. */
export const spacedUtr = (utr: string) => utr.replace(/(.{4})(?=.)/g, "$1 ");

/**
 * The question before a UTR is sent (client, 21 Dec 2026: "When they submit, ask for confirmation and allow 1-2 redo, not
 * more than that"). It takes the place of the box until it is answered.
 */
export function ConfirmUtr({ utr, busy, limited = true, onEdit, onSend }: {
  utr: string; busy: boolean;
  /** The customer's own form: says how often a wrong one can be corrected. */
  limited?: boolean; onEdit: () => void; onSend: () => void;
}) {
  return (
    <div role="group" aria-label="Check the UTR before sending" data-confirm-utr="" className="rounded-md border border-gold bg-ivory p-3 text-sm text-charcoal">
      <p className="font-bold text-navy">Is this UTR correct?</p>
      <p data-no-translate className="mt-1 break-all font-mono text-lg font-bold tracking-wide text-navy">{spacedUtr(utr)}</p>
      <p className="mt-1 text-xs text-slate">{limited ? "Compare it with your payment receipt. A wrong UTR can be corrected only 2 times." : "Compare it with the payment receipt."}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="outline" className="h-10 flex-1" disabled={busy} onClick={onEdit}>Edit</Button>
        <Button className="h-10 flex-1 bg-navy text-white" disabled={busy} onClick={onSend}>{busy ? "Sending…" : "Yes, send it"}</Button>
      </div>
    </div>
  );
}
