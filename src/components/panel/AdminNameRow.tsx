import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveAdminName } from "@/lib/admin-name";
import { ADMIN_NAME_MAX, tidyName } from "@/lib/admin-name-rules";
import { useApp } from "@/lib/store";

/** My profile > Account > Name, with Edit (client, 30 Dec 2026: "edit for name option is not there in admin login"). */
export function AdminNameRow() {
  const { user, renameUser } = useApp();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const name = user?.name ?? "";

  const close = () => { setDraft(null); setProblem(""); };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!user?.id || draft === null || saving) return;
    if (tidyName(draft) === name) { close(); return; }
    setSaving(true);
    let wrong: string;
    try { wrong = await saveAdminName(user.id, draft); } catch { wrong = "The name could not be saved. Check your internet and try again."; }
    setSaving(false);
    if (wrong) { setProblem(wrong); return; }
    renameUser(tidyName(draft));
    close();
    toast.success("Name saved");
  };

  if (draft === null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 py-1.5">
        <dt className="text-slate">Name</dt>
        <dd className="flex min-w-0 items-center gap-2 font-semibold text-navy">
          <span className="min-w-0 break-words" data-admin-name="">{name || "—"}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setDraft(name)} aria-label="Edit name">
            <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit
          </Button>
        </dd>
      </div>
    );
  }
  return (
    <div className="py-2.5">
      <dt><label htmlFor="admin-name" className="text-slate">Name</label></dt>
      <dd>
        <form onSubmit={(event) => void save(event)} className="mt-1.5 flex flex-wrap gap-2">
          <Input id="admin-name" className="min-w-0 basis-full sm:flex-1 sm:basis-0" value={draft} maxLength={ADMIN_NAME_MAX} autoFocus autoComplete="name"
            aria-invalid={Boolean(problem)} aria-describedby={problem ? "admin-name-problem" : undefined}
            onChange={(event) => { setDraft(event.target.value); setProblem(""); }}
            onKeyDown={(event) => { if (event.key === "Escape" && !saving) close(); }} />
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save name"}</Button>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancel</Button>
        </form>
        {problem && <p id="admin-name-problem" role="alert" className="mt-1.5 text-sm font-medium text-danger">{problem}</p>}
      </dd>
    </div>
  );
}
