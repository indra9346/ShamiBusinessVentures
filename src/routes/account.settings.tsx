import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel } from "@/components/panel/widgets";
import { accountNav } from "@/lib/account-nav";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useApp } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";
import { MyPriceAlertsPanel } from "@/components/site/MyPriceAlertsPanel";

export const Route = createFileRoute("/account/settings")({
  head: () => ({
    meta: [
      { title: "Account Settings | Shami Business Ventures" },
      { name: "description", content: "Choose what we tell you about." },
      { property: "og:title", content: "Account Settings | Shami" },
      { property: "og:description", content: "Notification preferences." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountSettings,
});

// No password box (client, 19 Dec 2026: "do we still need this? It's OTP based login right"): customers sign in with a
// one-time code only.
function AccountSettings() {
  const { user } = useApp();
  const [prefs, setPrefs] = useState({ order: true, offers: true, sms: false });
  const [loadingPrefs, setLoadingPrefs] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void supabase.from("customer_settings").select("value").eq("user_id", user.id).eq("key", "notifications").maybeSingle().then(({ data, error }) => {
      if (!active) return;
      if (error) toast.error("Could not load notification preferences", { description: error.message });
      else if (data?.value && typeof data.value === "object" && !Array.isArray(data.value)) {
        const value = data.value as Record<string, unknown>;
        setPrefs((old) => ({
          order: typeof value["order"] === "boolean" ? value["order"] : old.order,
          offers: typeof value["offers"] === "boolean" ? value["offers"] : old.offers,
          sms: typeof value["sms"] === "boolean" ? value["sms"] : old.sms,
        }));
      }
      setLoadingPrefs(false);
    });
    return () => { active = false; };
  }, [user?.id]);

  const savePreferences = async () => {
    if (!user?.id) { toast.error("Sign in to save notification preferences"); return; }
    setSavingPrefs(true);
    const { error } = await supabase.from("customer_settings").upsert(
      { user_id: user.id, key: "notifications", value: prefs },
      { onConflict: "user_id,key" },
    );
    setSavingPrefs(false);
    if (error) { toast.error("Could not save notification preferences", { description: error.message }); return; }
    toast.success("Notification preferences saved");
  };

  return (
    <PanelLayout items={accountNav} tone="customer" title="Account Settings" subtitle="Choose what we tell you about">
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Notification Preferences">
          <p className="mb-4 text-sm text-slate">Order notices always show in your account.</p>
          <div className="space-y-4">
            {([
              ["order", "Order & delivery updates"],
              ["offers", "Offers and bulk deals"],
              ["sms", "SMS alerts"],
            ] as const).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <span className="text-sm text-charcoal">{label}</span>
                <Switch disabled={loadingPrefs || savingPrefs}
                  checked={prefs[key]}
                  onCheckedChange={(v) => setPrefs((p) => ({ ...p, [key]: v }))}
                />
              </div>
            ))}
          </div>
          <div className="mt-6 flex justify-end"><Button disabled={loadingPrefs || savingPrefs} className="bg-navy text-white" onClick={() => void savePreferences()}>{savingPrefs ? "Saving…" : "Save Preferences"}</Button></div>
        </Panel>

        <MyPriceAlertsPanel />
      </div>
    </PanelLayout>
  );
}
