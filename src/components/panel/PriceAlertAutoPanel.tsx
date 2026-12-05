import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Send, Zap } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import {
  DEFAULT_PRICE_ALERT_SETTINGS, SUGGESTED_TEMPLATE_BODY, SUGGESTED_TEMPLATE_NAME, WHATSAPP_ENV, priceAlertSettingsProblem,
  type PriceAlertSettings,
} from "@/lib/price-alert-rules";

export type PriceAlertSetup = { settings: PriceAlertSettings; ready: boolean; tokenSet: boolean; phoneNumberIdSet: boolean; companyPhone: string };

/*
 * Admin › Price Alerts › Automatic WhatsApp (5 Dec 2026). Off, and it cannot be switched on until the server has the
 * WhatsApp Cloud API keys (set by the owner in Hostinger, never typed here). The steps to get there are on the panel.
 */
export function PriceAlertAutoPanel({ onSetup }: { onSetup?: (setup: PriceAlertSetup) => void }) {
  const [setup, setSetup] = useState<PriceAlertSetup | null>(null);
  const [form, setForm] = useState<PriceAlertSettings>(DEFAULT_PRICE_ALERT_SETTINGS);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testing, setTesting] = useState(false);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const next: PriceAlertSetup = STATIC_DATA_MODE
        ? { settings: DEFAULT_PRICE_ALERT_SETTINGS, ready: false, tokenSet: false, phoneNumberIdSet: false, companyPhone: "8310084308" }
        : await (await import("@/lib/price-alerts.functions")).getPriceAlertSetup();
      setSetup(next); setForm(next.settings); onSetup?.(next);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not read the settings");
    }
  }, [onSetup]);
  useEffect(() => { void load(); }, [load]);

  const save = async (next: PriceAlertSettings) => {
    const why = priceAlertSettingsProblem(next, Boolean(setup?.ready));
    if (why) { setProblem(why); return; }
    setSaving(true); setProblem("");
    try {
      if (STATIC_DATA_MODE) { setForm(next); toast.success("Preview: nothing is saved"); return; }
      const { savePriceAlertSettings } = await import("@/lib/price-alerts.functions");
      const saved = await savePriceAlertSettings({ data: {
        auto: next.auto, templateName: next.templateName, templateLanguage: next.templateLanguage, headOfficePhone: next.headOfficePhone,
        toHeadOffice: next.toHeadOffice, toPartners: next.toPartners, toCustomers: next.toCustomers,
      } });
      setForm(saved);
      if (setup) { const updated = { ...setup, settings: saved }; setSetup(updated); onSetup?.(updated); }
      toast.success("Price message settings saved");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true); setProblem("");
    try {
      if (STATIC_DATA_MODE) { toast.success("Preview: no message sent"); return; }
      const { sendPriceAlertTest } = await import("@/lib/price-alerts.functions");
      await sendPriceAlertTest({ data: { phone: testPhone, templateName: form.templateName, templateLanguage: form.templateLanguage } });
      toast.success("Test sent. Check WhatsApp on that phone.");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "The test did not go");
    } finally {
      setTesting(false);
    }
  };

  const sendNow = async () => {
    setSending(true); setProblem("");
    try {
      if (STATIC_DATA_MODE) { toast.success("Preview: nothing sent"); return; }
      const { sendPriceAlertsNow } = await import("@/lib/price-alerts.functions");
      const result = await sendPriceAlertsNow();
      if (!result.ran) setProblem(result.why ?? "Nothing was sent");
      else toast.success(result.changes ? `Sent ${result.sent} message${result.sent === 1 ? "" : "s"}${result.failed ? `, ${result.failed} failed` : ""}` : "No price changes waiting");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not send");
    } finally {
      setSending(false);
    }
  };

  const ready = Boolean(setup?.ready);
  return (
    <Panel id="automatic-whatsapp" title="Automatic WhatsApp (optional)" className="mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-ivory/60 p-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-navy"><Zap className="h-4 w-4 text-gold" aria-hidden /> Send price messages by themselves</p>
          <p className="mt-1 text-xs text-slate">
            {ready
              ? "The server has the WhatsApp keys. Switch on to send each price change about 10 minutes after it is made, to the people ticked below."
              : "Not set up yet: the server does not have the WhatsApp keys. Until then, share messages with one tap above (free, from your own WhatsApp)."}
          </p>
        </div>
        <Switch
          checked={form.auto}
          disabled={!ready || saving}
          onCheckedChange={(on) => void save({ ...form, auto: on })}
          aria-label="Automatic WhatsApp price messages"
        />
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-navy">
          Template name (approved by Meta)
          <Input value={form.templateName} onChange={(e) => setForm({ ...form, templateName: e.target.value })} placeholder={SUGGESTED_TEMPLATE_NAME} className="mt-1 h-10 font-mono" />
        </label>
        <label className="block text-xs font-semibold text-navy">
          Template language code
          <Input value={form.templateLanguage} onChange={(e) => setForm({ ...form, templateLanguage: e.target.value })} placeholder="en" className="mt-1 h-10 font-mono" />
        </label>
        <label className="block text-xs font-semibold text-navy sm:col-span-2">
          Head office WhatsApp number
          <Input value={form.headOfficePhone} onChange={(e) => setForm({ ...form, headOfficePhone: e.target.value })} placeholder={setup?.companyPhone || "10-digit mobile"} inputMode="tel" className="mt-1 h-10" />
          <span className="mt-1 block font-normal text-slate">{setup?.companyPhone ? `Empty: the company phone in Website details (${setup.companyPhone}).` : "Empty: the company phone in Website details."}</span>
        </label>
      </div>
      <fieldset className="mt-3 flex flex-wrap gap-4 text-sm text-charcoal">
        <legend className="mb-1 text-xs font-semibold text-navy">Who gets the messages</legend>
        {([["toHeadOffice", "Head office"], ["toPartners", "Channel partners of the godown"], ["toCustomers", "Customers who agreed"]] as const).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} className="h-4 w-4 accent-[#1f4d3a]" />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={saving} onClick={() => void save(form)} className="h-9 rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-midnight disabled:opacity-50">
          {saving ? "Saving…" : "Save settings"}
        </button>
        <button type="button" disabled={!ready || !form.auto || sending} onClick={() => void sendNow()} className="h-9 rounded-md border border-border px-4 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">
          {sending ? "Sending…" : "Send waiting changes now"}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="block text-xs font-semibold text-navy">
          Send a test to
          <Input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="10-digit mobile" inputMode="tel" className="mt-1 h-10 w-48" />
        </label>
        <button type="button" disabled={!ready || testing || !form.templateName} onClick={() => void test()} className="inline-flex h-10 items-center gap-1.5 rounded-md border border-emerald-600/40 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
          <Send className="h-3.5 w-3.5" aria-hidden /> {testing ? "Sending…" : "Send test"}
        </button>
      </div>
      {problem && <p role="alert" className="mt-3 text-xs font-semibold text-danger">{problem}</p>}

      <details className="mt-4 rounded-lg border border-border p-3 text-xs text-charcoal">
        <summary className="cursor-pointer font-semibold text-navy">How to set it up (owner, once)</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          <li>In Meta Business Suite (business.facebook.com), verify Shami Business Ventures and add a WhatsApp Business account with a phone number that is not used in the WhatsApp app.</li>
          <li>
            Create a message template named <span className="font-mono">{SUGGESTED_TEMPLATE_NAME}</span>, category Marketing, language English, with this body, and wait for Meta to approve it:
            <span className="mt-1 block rounded bg-ivory px-2 py-1 font-mono">{SUGGESTED_TEMPLATE_BODY}</span>
          </li>
          <li>Make a permanent access token (a system user with WhatsApp messaging permission) and copy the Phone number ID.</li>
          <li>In Hostinger hPanel › grainbazar.com › Environment variables, add <span className="font-mono">{WHATSAPP_ENV.token}</span> and <span className="font-mono">{WHATSAPP_ENV.phoneNumberId}</span>, then redeploy. Never type the token on this page or send it on WhatsApp.</li>
          <li>Come back here: enter the template name, send a test to your own phone, then switch on.</li>
        </ol>
        <p className="mt-2 text-slate">Meta charges for each marketing message; check Meta's current WhatsApp price list for India before switching on. Only customers who agreed get messages, and anyone can reply STOP (then stop them in the list above).</p>
        <p className="mt-1 text-slate">
          {`Server keys: token ${setup?.tokenSet ? "set" : "not set"}, phone number ID ${setup?.phoneNumberIdSet ? "set" : "not set"}.`}
        </p>
      </details>
    </Panel>
  );
}
