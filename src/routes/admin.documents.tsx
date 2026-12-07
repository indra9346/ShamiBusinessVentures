import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, Bell, CheckCircle2, ChevronDown, Clock, Copy, FileSignature, MessageCircle, Paperclip, RefreshCw, Search, Send, XCircle } from "lucide-react";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import { SignStatusBadge, SignTrail } from "@/components/signing/SignerDocuments";
import { SignedPdfButton } from "@/components/signing/SignedPdfButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { adminNav } from "@/lib/panel-nav";
import {
  SIGN_DOCUMENT_COLUMNS, SIGN_EVENT_COLUMNS, SIGN_FILE_BUCKET, SIGN_KINDS, countByStatus, documentProblem, fillTemplate, isOverdue, letterDate, sha256Hex,
  shortDevice, signFileObject, signFileProblem, signKindLabel, signLink, signRequestMessage, templateFor, whatsappLink, whenIst,
  type SignDocument, type SignEvent, type SignKind, type SignStatus, type SignerKind, type TemplateValues,
} from "@/lib/sign-documents";
import { useApp } from "@/lib/store";
import { isMissingInDatabase } from "@/lib/upi-store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/documents")({
  head: () => ({ meta: [{ title: "Documents to Sign | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminDocuments,
});

type Person = { id: string; kind: SignerKind; name: string; role: string; godown: string; phone: string; joinedOn: string };
const indiaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const daysFromToday = (days: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + days * 86_400_000));

// Static demo only: what the page looks like with a few documents (made-up people).
const DEMO_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const DEMO_PEOPLE: Person[] = [
  { id: "p-demo-1", kind: "partner", name: "Demo Partner", role: "Channel partner", godown: "Challakere Godown", phone: "", joinedOn: "" },
  { id: "s-demo-1", kind: "staff", name: "Demo Loader", role: "Loader", godown: "Challakere Godown", phone: "", joinedOn: "2026-11-01" },
];
const demoDoc = (over: Partial<SignDocument>): SignDocument => ({
  id: "demo", doc_no: "SIGN-000001", kind: "partner_agreement", title: "Channel partner agreement - Challakere Godown",
  body: "This agreement is made on 1 December 2026 between Shami Business Ventures Private Limited and Demo Partner.\n\n1. Role. The Partner runs the godown.",
  attachment_path: null, attachment_name: null, attachment_sha256: null, content_sha256: "0".repeat(64), signer_kind: "partner", partner_id: "p-demo-1",
  employee_id: null, signer_name: "Demo Partner", signer_role: "Channel partner", godown_name: "Challakere Godown", due_on: null, status: "sent",
  sent_by_name: "Test Admin", sent_ip: "49.37.10.20", created_at: "2026-12-01T05:00:00Z", first_viewed_at: null, signed_at: null, signed_name: null,
  signature_png: null, signed_ip: null, signed_user_agent: null, consent_text: null, declined_at: null, decline_reason: null, cancelled_at: null,
  cancelled_by_name: null, cancel_reason: null, ...over,
});
const DEMO_DOCS: SignDocument[] = [
  demoDoc({ id: "demo-1", status: "signed", signed_at: "2026-12-01T09:12:00Z", signed_name: "Demo Partner", signature_png: DEMO_PNG, signed_ip: "106.51.1.2",
    signed_user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", first_viewed_at: "2026-12-01T09:10:00Z" }),
  demoDoc({ id: "demo-2", doc_no: "SIGN-000002", kind: "appointment_letter", title: "Appointment letter - Demo Loader", signer_kind: "staff", partner_id: null,
    employee_id: "s-demo-1", signer_name: "Demo Loader", signer_role: "Loader", body: "Dear Demo Loader,\n\nWe are pleased to appoint you as Loader.", due_on: "2026-12-05",
    created_at: "2026-12-02T05:00:00Z" }),
];
const DEMO_EVENTS: SignEvent[] = [
  { id: 1, document_id: "demo-1", event: "sent", at: "2026-12-01T05:00:00Z", actor_name: "Test Admin", ip: "49.37.10.20", user_agent: "", note: "To Demo Partner (Channel partner, Challakere Godown)" },
  { id: 2, document_id: "demo-1", event: "viewed", at: "2026-12-01T09:10:00Z", actor_name: "Demo Partner", ip: "106.51.1.2", user_agent: "", note: "" },
  { id: 3, document_id: "demo-1", event: "signed", at: "2026-12-01T09:12:00Z", actor_name: "Demo Partner", ip: "106.51.1.2", user_agent: "", note: 'Signed as "Demo Partner"' },
];

/**
 * Documents to sign (3 Dec 2026; owner: "Integrate this for getting signatures from channel partners and staff
 * online"). Head office writes a letter, agreement or handover sheet from a ready text (or attaches a PDF or photo),
 * sends it to one or more partners or staff, shares the link on WhatsApp, and sees who signed what and when, with the
 * signature, IP address, device and audit trail, and the signed PDF.
 */
function AdminDocuments() {
  const { user } = useApp();
  const [docs, setDocs] = useState<SignDocument[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [problem, setProblem] = useState("");
  const [filter, setFilter] = useState<"all" | SignStatus>("all");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    if (STATIC_DATA_MODE) { setDocs(DEMO_DOCS); setPeople(DEMO_PEOPLE); return; }
    const [d, p, s, b] = await Promise.all([
      supabase.from("sign_documents").select(SIGN_DOCUMENT_COLUMNS).order("created_at", { ascending: false }).limit(500),
      supabase.from("channel_partners").select("id,name,phone,branch_id,status").eq("status", "active"),
      supabase.from("staff_employees").select("id,name,phone,designation,branch_id,joined_on,status").eq("status", "active"),
      supabase.from("branches").select("id,name"),
    ]);
    const godown = new Map(((b.data ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
    setPeople([
      ...((p.data ?? []) as { id: string; name: string; phone: string; branch_id: string }[]).map((row) => ({
        id: row.id, kind: "partner" as const, name: row.name, role: "Channel partner", godown: godown.get(row.branch_id) ?? row.branch_id, phone: row.phone ?? "", joinedOn: "" })),
      ...((s.data ?? []) as { id: string; name: string; phone: string; designation: string; branch_id: string; joined_on: string }[]).map((row) => ({
        id: row.id, kind: "staff" as const, name: row.name, role: row.designation || "Staff", godown: godown.get(row.branch_id) ?? row.branch_id, phone: row.phone ?? "", joinedOn: row.joined_on })),
    ].sort((x, y) => x.godown.localeCompare(y.godown) || x.name.localeCompare(y.name)));
    if (d.error) {
      setProblem(isMissingInDatabase(d.error) ? "The database does not have documents to sign yet: the 3 Dec 2026 update (20261203180000_online_signatures.sql) must be applied first." : "The documents could not be read. Open the page again.");
      setDocs([]);
      return;
    }
    setProblem("");
    setDocs((d.data ?? []) as unknown as SignDocument[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const counts = countByStatus(docs ?? []);
  const today = indiaToday();
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (docs ?? []).filter((doc) => (filter === "all" || doc.status === filter)
      && (!words || `${doc.doc_no} ${doc.title} ${doc.signer_name} ${doc.godown_name} ${doc.signer_role}`.toLowerCase().includes(words)));
  }, [docs, filter, search]);
  const pick = (status: SignStatus) => { setFilter(status); scrollToSection("documents"); };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Documents to Sign" subtitle="Send letters, agreements and handover sheets to channel partners and staff. They sign on their phone; you see who signed what and when.">
      {problem && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{problem}</p>}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Waiting for signature" value={String(counts.sent)} icon={Clock} onClick={() => pick("sent")} highlight={counts.sent > 0} />
        <StatCard label="Signed" value={String(counts.signed)} icon={CheckCircle2} onClick={() => pick("signed")} />
        <StatCard label="Declined" value={String(counts.declined)} icon={XCircle} onClick={() => pick("declined")} />
        <StatCard label="Cancelled" value={String(counts.cancelled)} icon={Ban} onClick={() => pick("cancelled")} />
      </div>

      <SendDocumentForm people={people} senderName={user?.name ?? ""} onSent={() => void load()} />

      <div className="mt-6">
        <Panel id="documents" title="All documents" action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, godown, title" className="h-9 w-56 pl-8" aria-label="Search documents" />
            </label>
            <select value={filter} onChange={(event) => setFilter(event.target.value as "all" | SignStatus)} className="h-9 rounded-md border border-input bg-white px-2 text-sm" aria-label="Status">
              <option value="all">All</option>
              <option value="sent">Waiting for signature</option>
              <option value="signed">Signed</option>
              <option value="declined">Declined</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
        }>
          {!docs ? <p className="text-sm text-slate">Loading…</p> : !shown.length ? <p className="text-sm text-slate">{docs.length ? "None match." : "No documents sent yet."}</p> : (
            <ul className="divide-y divide-border">
              {shown.map((doc) => (
                <DocumentRow key={doc.id} doc={doc} today={today} phone={people.find((person) => person.id === (doc.partner_id ?? doc.employee_id))?.phone ?? ""} onChanged={() => void load()} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <p className="mt-4 text-xs text-slate">
        A signature here is an electronic record under the IT Act, 2000: the drawn signature, typed name, time, IP address, device and an audit trail that
        cannot be changed. For documents the law wants on stamp paper or with an Aadhaar eSign (a lease or sale of property, a power of attorney, a large
        deposit agreement), use an Aadhaar eSign service instead.
      </p>
    </PanelLayout>
  );
}

/** Write or pick a ready text, choose who signs, attach a file if needed, and send: one document per person. */
function SendDocumentForm({ people, senderName, onSent }: { people: Person[]; senderName: string; onSent: () => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<SignKind>("partner_agreement");
  const [title, setTitle] = useState(templateFor("partner_agreement").title);
  const [body, setBody] = useState(templateFor("partner_agreement").body);
  const [signerKind, setSignerKind] = useState<SignerKind>("partner");
  const [selected, setSelected] = useState<string[]>([]);
  const [who, setWho] = useState("");
  const [dueOn, setDueOn] = useState(daysFromToday(7));
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const chooseKind = (next: SignKind) => {
    const template = templateFor(next);
    setKind(next);
    setTitle(template.title);
    setBody(template.body);
    if (template.for !== "both" && template.for !== signerKind) { setSignerKind(template.for); setSelected([]); }
  };
  const list = people.filter((person) => person.kind === signerKind
    && (!who.trim() || `${person.name} ${person.godown} ${person.role}`.toLowerCase().includes(who.trim().toLowerCase())));
  const chosen = people.filter((person) => selected.includes(person.id));
  const valuesFor = (person: Person): TemplateValues => ({
    name: person.name, godown: person.godown, role: person.role, joined_on: person.joinedOn ? letterDate(`${person.joinedOn}T12:00:00+05:30`) : "",
    date: letterDate(), sender: senderName,
  });
  const first = chosen[0];
  const preview = first ? { title: fillTemplate(title, valuesFor(first)), body: fillTemplate(body, valuesFor(first)) } : null;
  const fileProblem = file ? signFileProblem(file) : null;
  const firstProblem = !chosen.length ? "Choose who signs"
    : fileProblem ?? chosen.map((person) => documentProblem({ title: fillTemplate(title, valuesFor(person)), body: fillTemplate(body, valuesFor(person)), hasFile: Boolean(file) }))
      .find(Boolean) ?? null;

  const send = async () => {
    if (firstProblem) { toast.error(firstProblem); return; }
    if (STATIC_DATA_MODE) { toast.info("Demo only: nothing was sent."); return; }
    setBusy(true);
    try {
      let attachment: { path: string; name: string; sha256: string } | null = null;
      if (file) {
        const sha256 = await sha256Hex(await file.arrayBuffer());
        const path = signFileObject(file.name);
        const { error } = await supabase.storage.from(SIGN_FILE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new Error(`The file could not be uploaded: ${error.message}`);
        attachment = { path, name: file.name, sha256 };
      }
      let sent = 0;
      const failed: string[] = [];
      for (const person of chosen) {
        const values = valuesFor(person);
        const { error } = await supabase.rpc("send_sign_document", {
          _kind: kind, _title: fillTemplate(title, values), _body: fillTemplate(body, values), _signer_kind: person.kind, _signer_id: person.id,
          _due_on: dueOn || null, _attachment_path: attachment?.path ?? null, _attachment_name: attachment?.name ?? null, _attachment_sha256: attachment?.sha256 ?? null,
        });
        if (error) failed.push(`${person.name}: ${error.message}`); else sent += 1;
      }
      if (sent) toast.success(sent === 1 ? "Sent. Share the link on WhatsApp from the list below." : `Sent to ${sent} people. Share each link on WhatsApp from the list below.`);
      if (failed.length) toast.error(`Not sent to ${failed.join("; ")}`);
      if (sent) { setSelected([]); setFile(null); setOpen(false); onSent(); }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "It could not be sent. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button type="button" onClick={() => setOpen(true)} className="gap-2" data-testid="new-document"><FileSignature className="h-4 w-4" /> Send a document to sign</Button>
    );
  }
  return (
    <Panel title="Send a document to sign">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-navy">What is it</span>
            <select value={kind} onChange={(event) => chooseKind(event.target.value as SignKind)} className="h-10 w-full rounded-md border border-input bg-white px-2 text-sm" aria-label="What is it">
              {SIGN_KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-navy">Title</span>
            <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} aria-label="Title" />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-navy">Text</span>
            <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={14} className="font-mono text-[13px] leading-relaxed" aria-label="Text" />
            <span className="block text-[11px] text-slate">{"{{name}}, {{godown}}, {{role}}, {{joined_on}}, {{date}} and {{sender}} are filled in for each person. Fill in every blank (____) before sending; the text can't be changed after it is sent."}</span>
          </label>
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-navy">Attach a PDF or photo (optional)</span>
            <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-input px-3 py-2 text-sm text-slate hover:border-gold">
              <Paperclip className="h-4 w-4" />
              <span className="min-w-0 truncate">{file ? file.name : "Choose a file: the signer must open it before signing"}</span>
              <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" onChange={(event) => setFile(event.target.files?.[0] ?? null)} aria-label="Attach a file" />
            </label>
            {file && <button type="button" onClick={() => setFile(null)} className="text-xs font-semibold text-red-700">Remove the file</button>}
            {fileProblem && <p className="text-xs font-semibold text-red-700">{fileProblem}</p>}
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          <div className="space-y-2">
            <span className="text-xs font-semibold text-navy">Who signs</span>
            <div className="flex gap-2" role="tablist">
              {(["partner", "staff"] as const).map((value) => (
                <button key={value} type="button" role="tab" aria-selected={signerKind === value} onClick={() => { setSignerKind(value); setSelected([]); }}
                  className={cn("rounded-full border px-3 py-1.5 text-sm font-semibold", signerKind === value ? "border-navy bg-navy text-white" : "border-border text-navy hover:border-gold")}>
                  {value === "partner" ? "Channel partners" : "Staff"}
                </button>
              ))}
            </div>
            <Input value={who} onChange={(event) => setWho(event.target.value)} placeholder="Search name or godown" className="h-9" aria-label="Search people" />
            <div className="max-h-64 overflow-y-auto rounded-md border border-border">
              {!list.length ? <p className="p-3 text-sm text-slate">{signerKind === "staff" ? "No active staff logins. Add staff in Attendance > Staff." : "No active channel partners."}</p> : list.map((person) => (
                <label key={person.id} className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-0 hover:bg-muted/50">
                  <input type="checkbox" checked={selected.includes(person.id)} className="h-4 w-4 accent-[var(--navy)]"
                    onChange={(event) => setSelected((now) => (event.target.checked ? [...now, person.id] : now.filter((id) => id !== person.id)))} />
                  <span className="min-w-0">
                    <span className="block font-semibold text-navy">{person.name}</span>
                    <span className="block text-xs text-slate">{`${person.role} · ${person.godown}`}</span>
                  </span>
                </label>
              ))}
            </div>
            {list.length > 1 && (
              <button type="button" className="text-xs font-semibold text-navy hover:text-gold" onClick={() => setSelected(list.map((person) => person.id))}>{`Choose all ${list.length}`}</button>
            )}
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-navy">Sign by (optional)</span>
            <Input type="date" value={dueOn} min={indiaToday()} onChange={(event) => setDueOn(event.target.value)} className="h-9 w-48" aria-label="Sign by" />
          </label>
          {preview && first && (
            <div className="rounded-lg border border-border bg-ivory p-3" data-testid="send-preview">
              <p className="text-[11px] font-bold tracking-wide text-gold uppercase">{`What ${first.name} will see`}</p>
              <p className="mt-1 font-semibold break-words text-navy">{preview.title}</p>
              <p className="mt-2 line-clamp-[12] text-xs break-words whitespace-pre-wrap text-ink">{preview.body}</p>
            </div>
          )}
          {firstProblem && <p className="text-sm font-semibold text-amber-800" data-testid="send-problem">{firstProblem}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void send()} disabled={busy || Boolean(firstProblem)} className="gap-2">
              {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {chosen.length > 1 ? `Send to ${chosen.length} people` : "Send"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>Close</Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}

/** One document in the list; opens to its text, signature, trail and actions. */
function DocumentRow({ doc, today, phone, onChanged }: { doc: SignDocument; today: string; phone: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<SignEvent[] | undefined>(undefined);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const link = typeof window === "undefined" ? "" : signLink(window.location.origin, doc.signer_kind, doc.id);

  useEffect(() => {
    if (!open || events) return;
    if (STATIC_DATA_MODE) { setEvents(DEMO_EVENTS.filter((event) => event.document_id === doc.id)); return; }
    void supabase.from("sign_document_events").select(SIGN_EVENT_COLUMNS).eq("document_id", doc.id).order("at").order("id")
      .then(({ data }) => setEvents((data ?? []) as SignEvent[]));
  }, [open, events, doc.id]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(signRequestMessage(doc, link)); toast.success("Copied: paste it in WhatsApp or SMS"); }
    catch { toast.error(link); }
  };
  const remind = async () => {
    setBusy(true);
    const { error } = await supabase.rpc("remind_sign_document", { _id: doc.id });
    setBusy(false);
    if (error) toast.error(error.message); else { toast.success("Reminder sent to their panel"); setEvents(undefined); }
  };
  const cancel = async () => {
    setBusy(true);
    const { error } = await supabase.rpc("cancel_sign_document", { _id: doc.id, _reason: reason.trim() });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Cancelled");
    setCancelling(false);
    onChanged();
  };
  const openFile = async () => {
    if (!doc.attachment_path) return;
    const tab = window.open("", "_blank");
    const { data, error } = await supabase.storage.from(SIGN_FILE_BUCKET).createSignedUrl(doc.attachment_path, 300);
    if (error || !data?.signedUrl) { tab?.close(); toast.error("The file could not be opened"); return; }
    if (tab) tab.location.href = data.signedUrl; else window.location.href = data.signedUrl;
  };

  return (
    <li className="py-3">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full flex-wrap items-start justify-between gap-2 text-left" aria-expanded={open}>
        <span className="min-w-0">
          <span className="block font-semibold break-words text-navy">{doc.title}</span>
          <span className="block text-xs text-slate">
            <span data-no-translate>{doc.doc_no}</span> · <span>{`${doc.signer_name} (${doc.signer_role}, ${doc.godown_name})`}</span>
          </span>
          <span className="block text-xs text-slate">
            {doc.status === "signed" ? `Signed ${whenIst(doc.signed_at)}`
              : doc.status === "declined" ? `Declined ${whenIst(doc.declined_at)}: ${doc.decline_reason ?? ""}`
              : doc.status === "cancelled" ? `Cancelled ${whenIst(doc.cancelled_at)}: ${doc.cancel_reason ?? ""}`
              : `Sent ${whenIst(doc.created_at)}${doc.first_viewed_at ? " · opened" : " · not opened yet"}${doc.due_on ? ` · sign by ${doc.due_on}` : ""}`}
          </span>
          {isOverdue(doc, today) && <span className="block text-xs font-semibold text-red-700">Sign-by date passed</span>}
        </span>
        <span className="flex items-center gap-2">
          <SignStatusBadge status={doc.status} />
          <ChevronDown className={cn("h-4 w-4 text-slate transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 rounded-lg border border-border bg-muted/30 p-3" data-testid="document-detail">
          <div className="flex flex-wrap gap-2">
            {doc.status === "sent" && (
              <>
                <a href={whatsappLink(phone, signRequestMessage(doc, link))} target="_blank" rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1f8f4e] px-3 text-xs font-semibold text-white hover:opacity-90">
                  <MessageCircle className="h-3.5 w-3.5" /> Send link on WhatsApp
                </a>
                <Button type="button" size="sm" variant="outline" onClick={() => void copy()}><Copy className="h-3.5 w-3.5" /> Copy link</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void remind()} disabled={busy}><Bell className="h-3.5 w-3.5" /> Remind</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setCancelling(true)} disabled={busy} className="text-red-700"><Ban className="h-3.5 w-3.5" /> Cancel</Button>
              </>
            )}
            {doc.attachment_path && <Button type="button" size="sm" variant="outline" onClick={() => void openFile()}><Paperclip className="h-3.5 w-3.5" /> Attached file</Button>}
            <SignedPdfButton doc={doc} events={events} />
          </div>
          {cancelling && (
            <div className="space-y-2">
              <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={300} placeholder="Why it is cancelled (kept in the record)" />
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" onClick={() => void cancel()} disabled={busy || reason.trim().length < 3}>Cancel the document</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setCancelling(false)}>Keep it</Button>
              </div>
            </div>
          )}
          {doc.status === "signed" && (
            <div className="flex flex-wrap items-center gap-4 rounded-md bg-white p-3">
              {doc.signature_png && <img src={doc.signature_png} alt={`Signature of ${doc.signed_name ?? doc.signer_name}`} className="h-16 max-w-[220px] object-contain" />}
              <div className="text-xs text-slate">
                <p className="text-sm font-semibold text-emerald-800">{`Signed by ${doc.signed_name ?? doc.signer_name}`}</p>
                <p>{whenIst(doc.signed_at)}</p>
                <p>{[doc.signed_ip && `IP ${doc.signed_ip}`, shortDevice(doc.signed_user_agent)].filter(Boolean).join(" · ")}</p>
              </div>
            </div>
          )}
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-navy">{`${signKindLabel(doc.kind)}: the text as sent`}</summary>
            <p className="mt-2 max-h-72 overflow-y-auto rounded-md bg-white p-3 text-xs break-words whitespace-pre-wrap text-ink">{doc.body || "(only the attached file)"}</p>
            <p className="mt-1 text-[11px] break-all text-slate" data-no-translate>{`SHA-256 ${doc.content_sha256}`}</p>
          </details>
          {events ? <SignTrail events={events} /> : <p className="text-xs text-slate">Loading the history…</p>}
        </div>
      )}
    </li>
  );
}
