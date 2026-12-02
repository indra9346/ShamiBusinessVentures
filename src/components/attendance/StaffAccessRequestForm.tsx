import { useState } from "react";
import { CheckCircle2, UserPlus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { showAuthNotice } from "@/components/site/AuthNotice";
import { supabase } from "@/integrations/supabase/client";
import { useBranches } from "@/lib/branches";
import { cleanMobile } from "@/lib/attendance";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { normalisePhone } from "@/lib/otp";

/** What the staff login page says after a request (the database answers with one of these). */
export const ACCESS_REQUEST_REPLIES: Record<string, { title: string; body: string }> = {
  requested: { title: "Request sent", body: "The Grain Bazar office will check it, set your password and tell you. Then sign in here with your mobile number and that password." },
  already_requested: { title: "You have already asked", body: "Your request is with the Grain Bazar office. They will set your password and tell you." },
  already_staff: { title: "This mobile already has a staff login", body: "Sign in with your mobile number and password. Forgot the password? Ask the Grain Bazar office to set a new one." },
};

/**
 * "New staff? Request access" (2 Dec 2026): a new godown employee sends their details; head office approves it in
 * Attendance > Staff and sets their password. Nothing is created until then.
 */
export function StaffAccessRequestForm({ initialPhone = "" }: { initialPhone?: string }) {
  const { branches } = useBranches();
  const godowns = branches.filter((branch) => branch.active && !branch.vendorId);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(initialPhone);
  const [branchId, setBranchId] = useState("");
  const [designation, setDesignation] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const godown = branchId || (godowns.length === 1 ? godowns[0]!.id : "");

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const mobile = cleanMobile(phone);
    if (name.trim().length < 2) { showAuthNotice("Enter your full name"); return; }
    if (!mobile) { showAuthNotice("Enter a valid 10-digit Indian mobile number"); return; }
    if (!godown) { showAuthNotice("Choose your godown"); return; }
    if (STATIC_DATA_MODE) { setReply("requested"); return; }
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("request_staff_access", { _name: name.trim(), _phone: mobile, _branch_id: godown, _designation: designation.trim(), _note: note.trim() });
      if (error) { showAuthNotice("Could not send the request", error.message); return; }
      setReply(typeof data === "string" ? data : "requested");
    } finally {
      setBusy(false);
    }
  };

  if (reply) {
    const words = ACCESS_REQUEST_REPLIES[reply] ?? ACCESS_REQUEST_REPLIES["requested"]!;
    return (
      <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
        <p className="flex items-center gap-2 font-bold"><CheckCircle2 className="h-4 w-4" /> {words.title}</p>
        <p className="mt-1">{words.body}</p>
      </div>
    );
  }

  return (
    <form autoComplete="off" onSubmit={(event) => void send(event)} className="space-y-3 rounded-md border border-border bg-ivory/60 p-4" aria-label="Request staff access">
      <p className="text-sm font-bold text-navy">New staff? Request access</p>
      <p className="text-xs text-slate">Send your details. The Grain Bazar office approves them and gives you your password.</p>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-charcoal">Full name</span>
        <Input required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} name="request_name" /></label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-charcoal">Mobile number</span>
        <div className="flex items-center gap-2">
          <span className="rounded-md border border-border bg-white px-3 py-2 text-sm font-semibold text-navy">+91</span>
          <Input required inputMode="numeric" value={phone} onChange={(event) => setPhone(normalisePhone(event.target.value))} name="request_mobile" placeholder="98XXXXXXXX" />
        </div></label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-charcoal">Your godown</span>
        <select required value={godown} onChange={(event) => setBranchId(event.target.value)} name="request_godown" className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm">
          <option value="">Choose your godown</option>
          {godowns.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select></label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-charcoal">Your job (optional)</span>
        <Input maxLength={60} value={designation} onChange={(event) => setDesignation(event.target.value)} name="request_job" placeholder="Loader, Supervisor…" /></label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-charcoal">Note for the office (optional)</span>
        <Input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} name="request_note" placeholder="Who asked you to join, your joining date…" /></label>
      <button disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-md border border-navy py-2.5 text-sm font-semibold text-navy transition-colors hover:bg-navy hover:text-white disabled:opacity-60">
        <UserPlus className="h-4 w-4" /> {busy ? "Sending…" : "Send request"}
      </button>
    </form>
  );
}
