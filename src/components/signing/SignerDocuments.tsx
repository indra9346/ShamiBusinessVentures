import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, FileSignature, Paperclip, PenLine, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SignaturePad, type SignaturePadHandle } from "@/components/signing/SignaturePad";
import { SignedPdfButton } from "@/components/signing/SignedPdfButton";
import { supabase } from "@/integrations/supabase/client";
import {
  CONSENT_TEXT, SIGN_DOCUMENT_COLUMNS, SIGN_EVENT_COLUMNS, SIGN_FILE_BUCKET, eventWords, fingerprintSource, isOverdue, sha256Hex, signKindLabel, sortForSigner,
  statusWords, whenIst, type SignDocument, type SignEvent, type SignerKind,
} from "@/lib/sign-documents";
import { isMissingInDatabase } from "@/lib/upi-store";
import { cn } from "@/lib/utils";

const TONES = {
  amber: "bg-amber-100 text-amber-900",
  green: "bg-emerald-100 text-emerald-900",
  red: "bg-red-100 text-red-800",
  grey: "bg-slate-100 text-slate-700",
} as const;
const indiaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

export function SignStatusBadge({ status }: { status: string }) {
  const words = statusWords(status);
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-bold", TONES[words.tone])}>{words.label}</span>;
}

function openParam(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("open");
}
function forgetOpenParam() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has("open")) return;
  url.searchParams.delete("open");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/**
 * The signer's documents (3 Dec 2026), in the partner panel and on the staff app: the ones waiting first, each opened
 * to read and sign with a finger, or to decline; signed ones download as a PDF. Opened straight from a link
 * (?open=<id>) that head office shares on WhatsApp.
 */
export function SignerDocuments({ signer }: { signer: SignerKind }) {
  const [docs, setDocs] = useState<SignDocument[] | null>(null);
  const [problem, setProblem] = useState("");
  const [openId, setOpenId] = useState<string | null>(openParam);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("sign_documents").select(SIGN_DOCUMENT_COLUMNS).order("created_at", { ascending: false }).limit(200);
    if (error) {
      setProblem(isMissingInDatabase(error) ? "Documents to sign are not switched on yet. Please ask head office." : "Your documents could not be read. Check your internet and open the page again.");
      setDocs([]);
      return;
    }
    setProblem("");
    setDocs(sortForSigner((data ?? []) as unknown as SignDocument[]));
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = docs?.find((doc) => doc.id === openId) ?? null;
  if (open) {
    return <SignOne key={open.id} doc={open} signer={signer} onBack={() => { setOpenId(null); forgetOpenParam(); }} onChanged={() => void load()} />;
  }

  const today = indiaToday();
  const waiting = docs?.filter((doc) => doc.status === "sent") ?? [];
  return (
    <div className="space-y-4">
      {problem && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{problem}</p>}
      {openId && docs && !open && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          That document was not sent to this login. Sign in as the person it was sent to, or ask head office.
        </p>
      )}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gold/15 text-gold"><FileSignature className="h-5 w-5" /></span>
          <div className="min-w-0">
            <p className="font-semibold text-navy">{!docs ? "Loading…" : waiting.length === 0 ? "Nothing to sign" : waiting.length === 1 ? "1 document to sign" : `${waiting.length} documents to sign`}</p>
            <p className="text-xs text-slate">Head office sends letters, agreements and handover sheets here. Read each one, then sign with your finger.</p>
          </div>
        </div>
      </div>
      {!docs ? (
        <p className="flex items-center gap-2 text-sm text-slate"><RefreshCw className="h-4 w-4 animate-spin" /> Loading your documents…</p>
      ) : docs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-slate">No documents yet.</p>
      ) : (
        <ul className="space-y-2">
          {docs.map((doc) => (
            <li key={doc.id}>
              <button
                type="button"
                onClick={() => setOpenId(doc.id)}
                className={cn("w-full rounded-xl border bg-card p-4 text-left transition-colors hover:border-gold", doc.status === "sent" ? "border-amber-300" : "border-border")}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold break-words text-navy">{doc.title}</p>
                    <p className="text-xs text-slate"><span data-no-translate>{doc.doc_no}</span> · <span>{signKindLabel(doc.kind)}</span> · <span>{`From ${doc.sent_by_name || "head office"}, ${whenIst(doc.created_at)}`}</span></p>
                    {doc.status === "sent" && doc.due_on && (
                      <p className={cn("mt-1 text-xs font-semibold", isOverdue(doc, today) ? "text-red-700" : "text-amber-800")}>
                        {isOverdue(doc, today) ? `Sign-by date passed (${doc.due_on})` : `Please sign by ${doc.due_on}`}
                      </p>
                    )}
                    {doc.status === "signed" && <p className="mt-1 text-xs text-emerald-800">{`You signed on ${whenIst(doc.signed_at)}`}</p>}
                  </div>
                  <SignStatusBadge status={doc.status} />
                </div>
                <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-navy">
                  {doc.status === "sent" ? <><PenLine className="h-4 w-4" /> Read and sign</> : "Open"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One document: read it, open the attached file, sign (name, drawn signature, consent) or decline. */
function SignOne({ doc, signer, onBack, onChanged }: { doc: SignDocument; signer: SignerKind; onBack: () => void; onChanged: () => void }) {
  const [genuine, setGenuine] = useState<boolean | null>(null);
  const [events, setEvents] = useState<SignEvent[] | undefined>(undefined);
  const [fileOpened, setFileOpened] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileProblem, setFileProblem] = useState("");
  const [name, setName] = useState("");
  const [drawn, setDrawn] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const pad = useRef<SignaturePadHandle | null>(null);
  const waiting = doc.status === "sent";

  useEffect(() => {
    window.scrollTo({ top: 0 });
    void sha256Hex(fingerprintSource(doc.title, doc.body, doc.attachment_sha256)).then((hash) => setGenuine(hash === doc.content_sha256));
    void (async () => {
      if (waiting) await supabase.rpc("sign_document_seen", { _id: doc.id, _what: "document" });
      const { data } = await supabase.from("sign_document_events").select(SIGN_EVENT_COLUMNS).eq("document_id", doc.id).order("at").order("id");
      const rows = (data ?? []) as SignEvent[];
      setEvents(rows);
      if (rows.some((event) => event.event === "attachment_opened")) setFileOpened(true);
    })();
  }, [doc, waiting]);

  const openFile = async () => {
    if (!doc.attachment_path) return;
    setFileProblem("");
    setFileBusy(true);
    // Opened now, while the tap still counts, so the phone does not block it as a pop-up.
    const tab = window.open("", "_blank");
    try {
      const { data, error } = await supabase.storage.from(SIGN_FILE_BUCKET).download(doc.attachment_path);
      if (error || !data) throw new Error("download");
      if ((await sha256Hex(await data.arrayBuffer())) !== doc.attachment_sha256) {
        tab?.close();
        setFileProblem("The attached file is not the one that was sent. Do not sign: tell head office.");
        return;
      }
      const url = URL.createObjectURL(data);
      if (tab) tab.location.href = url;
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = doc.attachment_name ?? "document";
        link.click();
      }
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
      if (waiting) await supabase.rpc("sign_document_seen", { _id: doc.id, _what: "attachment" });
      setFileOpened(true);
    } catch {
      tab?.close();
      setFileProblem("The attached file could not be opened. Check your internet and try again.");
    } finally {
      setFileBusy(false);
    }
  };

  const typed = name.replace(/\s+/g, " ").trim();
  const needsFile = Boolean(doc.attachment_path) && !fileOpened;
  const ready = waiting && genuine === true && typed.length >= 2 && drawn && agreed && !needsFile;
  const missing = !waiting ? "" : genuine === false ? "" : needsFile ? "Open the attached file first." : typed.length < 2 ? "Type your full name." : !drawn ? "Draw your signature in the box." : !agreed ? "Tick the box to agree." : "";

  const sign = async () => {
    const png = pad.current?.toPng();
    if (!png) { toast.error("Draw your signature in the box"); return; }
    setBusy(true);
    const shown = await sha256Hex(fingerprintSource(doc.title, doc.body, doc.attachment_sha256));
    const { error } = await supabase.rpc("sign_document", { _id: doc.id, _signed_name: typed, _signature_png: png, _content_sha256: shown, _consent_text: CONSENT_TEXT });
    setBusy(false);
    if (error) { toast.error(error.message || "It could not be signed. Try again."); return; }
    toast.success("Signed. Head office has been told.");
    onChanged();
  };
  const decline = async () => {
    if (reason.trim().length < 3) { toast.error("Say why you are not signing"); return; }
    setBusy(true);
    const { error } = await supabase.rpc("decline_sign_document", { _id: doc.id, _reason: reason.trim() });
    setBusy(false);
    if (error) { toast.error(error.message || "It could not be sent. Try again."); return; }
    toast.success("Head office has been told you are not signing.");
    onChanged();
  };

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy hover:text-gold">
        <ArrowLeft className="h-4 w-4" /> All documents
      </button>

      <article className="rounded-xl border border-border bg-card">
        <header className="border-b border-border p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-[11px] font-bold tracking-wide text-gold uppercase">{signKindLabel(doc.kind)}</p>
            <SignStatusBadge status={doc.status} />
          </div>
          <h2 className="mt-1 text-lg font-bold break-words text-navy sm:text-xl">{doc.title}</h2>
          <p className="mt-1 text-xs text-slate">
            <span data-no-translate>{doc.doc_no}</span> · <span>{`From ${doc.sent_by_name || "head office"}, ${whenIst(doc.created_at)}`}</span>
            {doc.due_on && waiting && <> · <span>{`Sign by ${doc.due_on}`}</span></>}
          </p>
          <p className="mt-1 text-xs text-slate">{`For ${doc.signer_name}, ${[doc.signer_role, doc.godown_name].filter(Boolean).join(", ")}`}</p>
        </header>
        {doc.body && <div data-testid="sign-body" className="p-4 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-ink sm:p-5">{doc.body}</div>}
        {doc.attachment_path && (
          <div className="border-t border-border p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/60 p-3">
              <p className="flex min-w-0 items-center gap-2 text-sm text-navy">
                <Paperclip className="h-4 w-4 shrink-0" />
                <span className="truncate" data-no-translate>{doc.attachment_name ?? "Attached file"}</span>
                {fileOpened && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-label="Opened" />}
              </p>
              <Button type="button" size="sm" variant={fileOpened ? "outline" : "default"} onClick={() => void openFile()} disabled={fileBusy}>
                {fileBusy && <RefreshCw className="h-4 w-4 animate-spin" />} Open attached file
              </Button>
            </div>
            {waiting && !fileOpened && <p className="mt-2 text-xs text-amber-800">This document includes the attached file. Open and read it before signing.</p>}
            {fileProblem && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{fileProblem}</p>}
          </div>
        )}
      </article>

      {genuine === false && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> This document does not match what head office sent. Do not sign it: tell head office.
        </p>
      )}

      {waiting && !declining && (
        <section className="space-y-4 rounded-xl border-2 border-gold/50 bg-card p-4 sm:p-5" aria-label="Sign this document">
          <h3 className="flex items-center gap-2 font-bold text-navy"><PenLine className="h-5 w-5 text-gold" /> Sign this document</h3>
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold text-navy">Your full name</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder={doc.signer_name} autoComplete="name" maxLength={80} className="h-11 text-base" />
          </label>
          <div className="space-y-1.5">
            <span className="text-sm font-semibold text-navy">Your signature</span>
            <SignaturePad ref={pad} onChange={setDrawn} disabled={busy} />
          </div>
          <label className="flex items-start gap-3 rounded-lg bg-muted/50 p-3 text-sm text-ink">
            <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--navy)]" />
            <span>{CONSENT_TEXT}</span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="lg" onClick={() => void sign()} disabled={!ready || busy} className="min-w-40">
              {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Sign document
            </Button>
            <button type="button" onClick={() => setDeclining(true)} className="text-sm font-semibold text-slate underline-offset-2 hover:text-red-700 hover:underline">I won't sign this</button>
          </div>
          {missing && <p className="text-xs text-slate">{missing}</p>}
          <p className="text-[11px] text-slate">{`Signing as the ${signer === "staff" ? "staff member" : "channel partner"} signed in on this phone. The date, time, IP address and device are recorded.`}</p>
        </section>
      )}

      {waiting && declining && (
        <section className="space-y-3 rounded-xl border border-red-200 bg-card p-4 sm:p-5" aria-label="Decline this document">
          <h3 className="flex items-center gap-2 font-bold text-red-800"><XCircle className="h-5 w-5" /> Not signing</h3>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={300} placeholder="Tell head office why, for example what is wrong in it" />
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="destructive" onClick={() => void decline()} disabled={busy || reason.trim().length < 3}>Send to head office</Button>
            <Button type="button" variant="outline" onClick={() => setDeclining(false)} disabled={busy}>Back to signing</Button>
          </div>
        </section>
      )}

      {!waiting && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
          {doc.status === "signed" && (
            <div className="flex flex-wrap items-center gap-4">
              {doc.signature_png && <img src={doc.signature_png} alt="Your signature" className="h-16 max-w-[220px] rounded border border-border bg-white object-contain p-1" />}
              <div className="text-sm">
                <p className="flex items-center gap-1.5 font-semibold text-emerald-800"><CheckCircle2 className="h-4 w-4" />{`Signed by ${doc.signed_name ?? doc.signer_name}`}</p>
                <p className="text-xs text-slate">{whenIst(doc.signed_at)}</p>
              </div>
            </div>
          )}
          {doc.status === "declined" && <p className="text-sm text-red-800">{`You declined on ${whenIst(doc.declined_at)}: ${doc.decline_reason ?? ""}`}</p>}
          {doc.status === "cancelled" && <p className="text-sm text-slate">{`Head office cancelled this on ${whenIst(doc.cancelled_at)}: ${doc.cancel_reason ?? ""}`}</p>}
          <SignedPdfButton doc={doc} events={events} />
        </section>
      )}

      {events && events.length > 0 && (
        <details className="rounded-xl border border-border bg-card p-4 text-sm">
          <summary className="flex cursor-pointer items-center gap-2 font-semibold text-navy"><Clock className="h-4 w-4" /> History of this document</summary>
          <SignTrail events={events} />
        </details>
      )}
    </div>
  );
}

/** The audit trail as a list: when, what, who, from where. */
export function SignTrail({ events }: { events: SignEvent[] }) {
  return (
    <ol className="mt-3 space-y-2">
      {events.map((event) => (
        <li key={event.id} className="border-l-2 border-gold/50 pl-3">
          <p className="text-xs text-slate">{whenIst(event.at)}</p>
          <p className="text-sm text-navy"><TrailLine event={event} /></p>
        </li>
      ))}
    </ol>
  );
}

function TrailLine({ event }: { event: SignEvent }) {
  const by = event.actor_name ? ` · ${event.actor_name}` : "";
  const from = event.ip ? ` · IP ${event.ip}` : "";
  return <>{`${eventWords(event.event)}${by}${from}`}{event.note && <span className="block text-xs text-slate">{event.note}</span>}</>;
}
