import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/panel/widgets";
import { Input } from "@/components/ui/input";
import { loadWhatsappGroup, saveWhatsappGroup } from "@/lib/whatsapp-group";

/** Admin > Price Alerts: the invite link that customers get after they sign up for price updates (19 Dec 2026). */
export function WhatsappGroupPanel() {
  const [saved, setSaved] = useState("");
  const [typed, setTyped] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let live = true;
    void loadWhatsappGroup()
      .then((link) => { if (live) { setSaved(link); setTyped(link); } })
      .catch((cause) => { if (live) setProblem(cause instanceof Error ? cause.message : "Could not read the settings"); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true); setProblem("");
    try {
      const link = await saveWhatsappGroup(typed);
      setSaved(link); setTyped(link);
      toast.success(link ? "WhatsApp group link saved" : "WhatsApp group link removed");
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel id="whatsapp-group" title="WhatsApp group link" className="mt-6">
      <p className="text-sm text-slate">
        Customers who sign up for price updates get a button to join this group. WhatsApp does not let any website add people by itself; they tap Join once.
      </p>
      <form onSubmit={save} className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end" noValidate>
        <label className="block min-w-0 flex-1 text-xs font-semibold text-navy">
          Invite link
          <Input value={typed} onChange={(e) => { setTyped(e.target.value); setProblem(""); }} disabled={loading || saving} inputMode="url" autoComplete="off" spellCheck={false}
            placeholder="https://chat.whatsapp.com/..." className="mt-1 h-10 font-mono" />
        </label>
        <button type="submit" disabled={loading || saving || typed.trim() === saved} className="h-10 shrink-0 rounded-md bg-navy px-5 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-50">
          {saving ? "Saving…" : "Save link"}
        </button>
      </form>
      {problem && <p role="alert" className="mt-2 text-xs font-semibold text-danger">{problem}</p>}
      <p className="mt-2 text-xs text-slate">
        In WhatsApp: open the group, tap its name, then Invite via link, then Copy link. In a group every member sees the others' numbers; a WhatsApp Channel link also works here and hides them.
      </p>
      {!loading && !saved && <p className="mt-2 text-xs font-semibold text-amber-800">No link saved yet, so customers do not see the button.</p>}
    </Panel>
  );
}
