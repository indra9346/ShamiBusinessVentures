import { useEffect, useState } from "react";
import { toast } from "sonner";
import { MessageCircle } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { JoinWhatsappGroup } from "@/components/site/JoinWhatsappGroup";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useApp } from "@/lib/store";
import { useBranches, useShopperPin } from "@/lib/branches";
import { servingGodownOf } from "@/lib/godown-rules";
import { indianMobileOf, myPriceAlerts, setMyPriceAlerts } from "@/lib/price-alerts";

/*
 * Account › Settings › WhatsApp price updates (5 Dec 2026). The customer turns the price messages on (with the mobile
 * they use on WhatsApp) or off. Turning off stops them at once and is written down.
 */
export function MyPriceAlertsPanel() {
  const { user, addresses } = useApp();
  const { branches } = useBranches();
  const [chosenPin] = useShopperPin();
  const pin = chosenPin || ((addresses.find((address) => address.default) ?? addresses[0])?.pin ?? "");
  const godown = servingGodownOf(branches, pin) ?? null;
  const [on, setOn] = useState(false);
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void myPriceAlerts()
      .then((mine) => { if (live) { setOn(mine.subscribed); if (mine.phone) setPhone(mine.phone); } })
      .catch(() => { /* the panel still works; saving says what is wrong */ })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const save = async (next: boolean) => {
    if (next && !indianMobileOf(phone)) { setProblem("Enter a valid 10-digit mobile number"); return; }
    setSaving(true); setProblem(null);
    try {
      const mine = await setMyPriceAlerts(next, phone, godown?.id ?? null);
      setOn(mine.subscribed);
      toast.success(mine.subscribed ? "You will get price updates on WhatsApp" : "Price updates stopped");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title="WhatsApp price updates">
      <div className="flex items-start justify-between gap-4">
        <p className="flex items-start gap-2 text-sm text-charcoal">
          <MessageCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden />
          <span>
            {godown
              ? `Get a WhatsApp message when our prices change at our ${godown.city || godown.name} godown. No other messages; reply STOP at any time.`
              : "Get a WhatsApp message when our prices change. No other messages; reply STOP at any time."}
          </span>
        </p>
        <Switch checked={on} disabled={loading || saving} onCheckedChange={(next) => void save(next)} aria-label="WhatsApp price updates" />
      </div>
      <label className="mt-4 block text-xs font-semibold text-navy">
        Mobile number (WhatsApp)
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" maxLength={16} placeholder="10-digit mobile" className="mt-1 h-10 max-w-xs" disabled={saving} />
      </label>
      {on && <button type="button" disabled={saving} onClick={() => void save(true)} className="mt-2 text-xs font-semibold text-navy underline hover:text-gold disabled:opacity-50">Save this number</button>}
      {problem && <p role="alert" className="mt-2 text-xs font-semibold text-danger">{problem}</p>}
      {on && <JoinWhatsappGroup className="mt-4" />}
    </Panel>
  );
}
