import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, Copy, UserPlus, X } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STAFF_LOGIN_URL, staffPasswordProblem } from "@/lib/attendance";
import { suggestPartnerPassword } from "@/lib/partners";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";

type Request = Database["public"]["Tables"]["staff_access_requests"]["Row"];
type Godown = { id: string; name: string };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

/**
 * Staff access requests (2 Dec 2026): new godown employees ask on the staff login page; head office approves (sets the
 * password, which creates the staff login, and copies the details to share) or rejects with a reason.
 */
export function StaffAccessRequests({ godowns, onChanged }: { godowns: Godown[]; onChanged: () => Promise<void> }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (STATIC_DATA_MODE) return;
    const { data, error: readError } = await supabase.from("staff_access_requests").select("*").order("created_at", { ascending: false }).limit(100);
    if (readError) { setError(/does not exist|schema cache/i.test(readError.message) ? "Staff access requests are not set up in the database yet." : readError.message); return; }
    setError("");
    setRequests(data ?? []);
  }, []);
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { window.removeEventListener("focus", onFocus); window.clearInterval(timer); };
  }, [load]);

  const pending = requests.filter((request) => request.status === "pending");
  const decided = requests.filter((request) => request.status !== "pending").slice(0, 10);
  const godownName = (id: string) => godowns.find((godown) => godown.id === id)?.name ?? id;

  return (
    <Panel title={`Staff access requests${pending.length ? ` (${pending.length} waiting)` : ""}`} className="xl:col-span-2">
      {error && <p className="mb-2 text-sm font-semibold text-red-700">{error}</p>}
      <p className="mb-3 text-xs text-slate">New employees ask from the staff login page ({STAFF_LOGIN_URL}). Approve to set their password and create their login; the details are copied for you to share.</p>
      {!pending.length ? <p className="text-sm text-slate">No requests waiting.</p> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {pending.map((request) => <RequestCard key={request.id} request={request} godowns={godowns} onDone={async () => { await load(); await onChanged(); }} />)}
        </div>
      )}
      {decided.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-xs font-semibold text-slate">Recently decided ({decided.length})</summary>
          <ul className="mt-2 space-y-1">
            {decided.map((request) => (
              <li key={request.id} className="text-xs text-charcoal">
                <span className={request.status === "approved" ? "font-semibold text-emerald-700" : "font-semibold text-red-700"}>{request.status === "approved" ? "Approved" : "Rejected"}</span>
                {` · ${request.name} · ${request.phone} · ${godownName(request.branch_id)} · ${request.decided_by_name} ${when(request.decided_at)}`}
                {request.decision_note ? ` · ${request.decision_note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

function RequestCard({ request, godowns, onDone }: { request: Request; godowns: Godown[]; onDone: () => Promise<void> }) {
  const [name, setName] = useState(request.name);
  const [branchId, setBranchId] = useState(request.branch_id);
  const [designation, setDesignation] = useState(request.designation);
  const [password, setPassword] = useState(() => suggestPartnerPassword());
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);

  const approve = async () => {
    const problem = staffPasswordProblem(password);
    if (problem) { toast.error(problem); return; }
    setBusy(true);
    try {
      const { approveStaffAccessRequest } = await import("@/lib/attendance.functions");
      const result = await approveStaffAccessRequest({ data: { requestId: request.id, name: name.trim(), branchId, designation: designation.trim(), password } });
      void navigator.clipboard?.writeText(`${STAFF_LOGIN_URL}\nMobile: ${result.phone}\nPassword: ${password}`).catch(() => undefined);
      toast.success(`${name.trim()} approved for ${result.godown}`, { description: `Login details copied: mobile ${result.phone} and the password. Share them with the employee.` });
      await onDone();
    } catch (cause) {
      toast.error("Could not approve the request", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (reason.trim().length < 3) { toast.error("Write a short reason for the employee's record"); return; }
    setBusy(true);
    try {
      const { rejectStaffAccessRequest } = await import("@/lib/attendance.functions");
      await rejectStaffAccessRequest({ data: { requestId: request.id, reason: reason.trim() } });
      toast.success(`Request from ${request.name} rejected`);
      await onDone();
    } catch (cause) {
      toast.error("Could not reject the request", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-gold/40 bg-ivory/60 p-3 text-sm">
      <p className="font-bold text-navy">{request.name} <span className="font-normal text-slate">· {request.phone}</span></p>
      <p className="text-xs text-slate">Asked {when(request.created_at)}{request.note ? ` · “${request.note}”` : ""}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="block"><span className="mb-0.5 block text-[11px] font-semibold text-charcoal">Name</span><Input value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="block"><span className="mb-0.5 block text-[11px] font-semibold text-charcoal">Godown</span>
          <select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm">
            {!godowns.some((godown) => godown.id === branchId) && <option value={branchId}>{branchId}</option>}
            {godowns.map((godown) => <option key={godown.id} value={godown.id}>{godown.name}</option>)}
          </select></label>
        <label className="block"><span className="mb-0.5 block text-[11px] font-semibold text-charcoal">Job</span><Input value={designation} onChange={(event) => setDesignation(event.target.value)} placeholder="Loader, Supervisor…" /></label>
        <label className="block"><span className="mb-0.5 block text-[11px] font-semibold text-charcoal">Password to give them</span>
          <div className="flex gap-1">
            <Input value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
            <button type="button" onClick={() => setPassword(suggestPartnerPassword())} className="shrink-0 rounded-md border border-border px-2 text-xs font-semibold text-navy">Suggest</button>
          </div></label>
      </div>
      {rejecting ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (e.g. not our employee)" className="min-w-[12rem] flex-1" />
          <button type="button" disabled={busy} onClick={() => void reject()} className="inline-flex items-center gap-1 rounded-md bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"><X className="h-3.5 w-3.5" /> Reject</button>
          <button type="button" onClick={() => setRejecting(false)} className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-navy">Back</button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={busy || !branchId} onClick={() => void approve()} className="inline-flex items-center gap-1 rounded-md bg-navy px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">
            <Check className="h-3.5 w-3.5" /> {busy ? "Creating login…" : "Approve and create login"}
          </button>
          <button type="button" onClick={() => setRejecting(true)} className="inline-flex items-center gap-1 rounded-md border border-red-300 px-3 py-2 text-xs font-semibold text-red-700"><X className="h-3.5 w-3.5" /> Reject</button>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(request.phone); toast.success("Mobile copied"); }} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-xs font-semibold text-navy"><Copy className="h-3.5 w-3.5" /> Mobile</button>
        </div>
      )}
      <p className="mt-2 flex items-center gap-1 text-[11px] text-amber-800"><UserPlus className="h-3 w-3" /> Name, mobile and godown can't be changed after the login is created.</p>
    </div>
  );
}
