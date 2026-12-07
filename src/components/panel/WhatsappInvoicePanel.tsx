import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, MessageCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { DEFAULT_WHATSAPP_INVOICE, SUGGESTED_INVOICE_TEMPLATE, whatsappInvoiceProblem, type WhatsappInvoiceSettings } from "@/lib/whatsapp-invoice";
import { cn } from "@/lib/utils";

type Recent = { order_no: string; kind: string; status: string; sent_to: string; detail: string; created_at: string; updated_at: string | null };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const KIND: Record<string, string> = { invoice_whatsapp: "Automatic", invoice_whatsapp_share: "One tap" };
const TONE: Record<string, string> = { sent: "text-emerald-700", failed: "text-red-700", skipped: "text-slate", sending: "text-amber-800" };

/*
 * Admin › Settings › Customer messages: the invoice on WhatsApp after payment (owner, 7 Dec 2026: "After payment received
 * invoice get in whatsapp to customer"). The one-tap button on paid orders works today. Automatic sending (the invoice PDF
 * from Zoho Books, sent by WhatsApp's Cloud API when the payment is confirmed) needs the owner's WhatsApp Business number,
 * the approved template below and the two keys on the server; then the switch goes on, for orders from then on.
 */
export function WhatsappInvoicePanel() {
  const [settings, setSettings] = useState<WhatsappInvoiceSettings>(DEFAULT_WHATSAPP_INVOICE);
  const [keysReady, setKeysReady] = useState(false);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const load = useCallback(async () => {
    if (STATIC_DATA_MODE) return;
    try {
      const { getWhatsappInvoiceSettings } = await import("@/lib/zoho-commerce.functions");
      const data = await getWhatsappInvoiceSettings();
      setSettings(data.settings); setKeysReady(data.keysReady); setRecent(data.recent as Recent[]); setProblem("");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not read the WhatsApp invoice settings");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (next: WhatsappInvoiceSettings) => {
    const why = whatsappInvoiceProblem(next, keysReady);
    if (why) { setProblem(why); return; }
    setSaving(true); setProblem("");
    try {
      if (STATIC_DATA_MODE) { setSettings(next); toast.success("Preview: nothing is saved"); return; }
      const { setWhatsappInvoiceSettings } = await import("@/lib/zoho-commerce.functions");
      setSettings(await setWhatsappInvoiceSettings({ data: { auto: next.auto, templateName: next.templateName, templateLanguage: next.templateLanguage } }));
      toast.success("WhatsApp invoice settings saved");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title="Invoice on WhatsApp after payment" action={<Button size="sm" variant="outline" onClick={() => void load()} aria-label="Refresh"><RefreshCw className="h-4 w-4" /></Button>}>
      <div className="grid gap-4 text-sm">
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
          <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-4 w-4" />Works today: one tap</p>
          <p className="mt-1 text-xs">On a paid order (Orders › the order, or the partner's Orders to confirm), tap "Send invoice on WhatsApp". WhatsApp opens with the customer's number and a message with the payment, the order number and the invoice link; press Send. The link opens the Zoho Books invoice and its PDF without a login.</p>
        </div>
        <div className={cn("rounded-md border p-3", keysReady ? "border-emerald-200 bg-white" : "border-amber-200 bg-amber-50 text-amber-900")}>
          <p className="flex items-center gap-1.5 font-semibold">
            {keysReady ? <CheckCircle2 className="h-4 w-4 text-emerald-700" /> : <TriangleAlert className="h-4 w-4" />}
            {keysReady ? "WhatsApp keys are on the server" : "Automatic sending is not set up yet"}
          </p>
          {!keysReady && (
            <p className="mt-1 text-xs">To send the invoice PDF automatically from your own WhatsApp Business number: verify the business in Meta Business Manager, add the number to the WhatsApp Cloud API, create the template below and wait for Meta to approve it, then put WHATSAPP_CLOUD_TOKEN and WHATSAPP_PHONE_NUMBER_ID in the Hostinger environment (the same keys as price alerts) and switch this on.</p>
          )}
        </div>
        <label className="flex items-start gap-3">
          <Switch checked={settings.auto} disabled={saving || (!keysReady && !settings.auto)} onCheckedChange={(auto) => void save({ ...settings, auto })} />
          <span><span className="flex items-center gap-1.5 font-semibold text-navy"><MessageCircle className="h-4 w-4" />Send the invoice automatically when the payment is confirmed</span>
            <span className="block text-xs text-slate">Once per order, when Zoho Books has made the invoice: the invoice PDF goes to the customer's mobile on WhatsApp with the approved template. Only orders placed after the switch goes on.</span></span>
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs font-semibold text-slate">Template name (as approved in Meta)
            <Input className="w-56" value={settings.templateName} maxLength={120} onChange={(e) => setSettings({ ...settings, templateName: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate">Template language code
            <Input className="w-24" value={settings.templateLanguage} maxLength={10} onChange={(e) => setSettings({ ...settings, templateLanguage: e.target.value })} />
          </label>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void save(settings)}>Save template</Button>
        </div>
        <div className="rounded-md border border-border bg-slate-50 p-3 text-xs">
          <p className="mb-1 font-bold uppercase tracking-wide text-slate">Template to create in WhatsApp Manager</p>
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-2 gap-y-1">
            <dt className="text-slate">Name</dt><dd className="font-mono text-navy">{SUGGESTED_INVOICE_TEMPLATE.name}</dd>
            <dt className="text-slate">Category</dt><dd>{SUGGESTED_INVOICE_TEMPLATE.category}</dd>
            <dt className="text-slate">Language</dt><dd>{SUGGESTED_INVOICE_TEMPLATE.language}</dd>
            <dt className="text-slate">Header</dt><dd>{SUGGESTED_INVOICE_TEMPLATE.header}</dd>
            <dt className="text-slate">Body</dt><dd className="text-charcoal">{SUGGESTED_INVOICE_TEMPLATE.body}</dd>
          </dl>
          <p className="mt-2 text-slate">{"{{1}} name, {{2}} amount, {{3}} order number, {{4}} invoice number."}</p>
        </div>
        {problem && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700">{problem}</p>}
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate">Latest invoices on WhatsApp</p>
          {recent.length === 0 ? <p className="text-xs text-slate">None yet.</p> : (
            <ul className="divide-y divide-border text-xs">
              {recent.map((r) => (
                <li key={`${r.order_no}-${r.kind}`} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span><span className="font-mono font-semibold text-navy">{r.order_no}</span>{` · ${KIND[r.kind] ?? r.kind} · ${r.sent_to || "—"} · ${when(r.updated_at || r.created_at)}`}</span>
                  <span className={cn("font-semibold", TONE[r.status] ?? "text-slate")}>{`${r.status}${r.detail ? `: ${r.detail}` : ""}`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
