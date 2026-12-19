import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDownRight, ArrowUpRight, Copy, MessageCircle, Send, Tags, Users, UsersRound, Zap } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard } from "@/components/panel/widgets";
import { PriceAlertAutoPanel, type PriceAlertSetup } from "@/components/panel/PriceAlertAutoPanel";
import { WhatsappGroupPanel } from "@/components/panel/WhatsappGroupPanel";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { adminNav } from "@/lib/panel-nav";
import { useApp } from "@/lib/store";
import { useBranches } from "@/lib/branches";
import { useSiteDetails } from "@/lib/site-details";
import { SITE_URL } from "@/lib/seo";
import {
  PRICE_SOURCE_LABEL, PRICE_STATUS_LABEL, RECIPIENT_LABEL, addPriceAlertSubscriber, godownLabel, godownsOfChange, indianMobileOf,
  listPriceAlertMessages, listPriceAlertSubscribers, listPriceChanges, listPricePartners, logPriceAlertShare, onPriceAlertsChanged,
  priceAlertMessage, priceMove, priceRecipients, rupeeText, setPriceAlertSubscriber, setPriceChangeStatus, whatsappNumber,
  whatsappShareLink, type PriceAlertMessageLog, type PriceAlertSubscriber, type PriceChange, type PriceChangeStatus, type PriceGodown,
  type PricePartner, type PriceRecipient,
} from "@/lib/price-alerts";
import { cn } from "@/lib/utils";

/*
 * Admin › Price Alerts (client, 5 Dec 2026: "If price update in app get notification on whatsapp"). Every price change
 * is listed here by the database itself (admin edit, Zoho price sync, pricing sheet). Tick the changes, then share the
 * ready message: one tap per customer who agreed, per channel partner of the godown, the head office, or a WhatsApp
 * group. WhatsApp opens with the message; it goes from the admin's own WhatsApp, and the tap is written down. The
 * automatic sender (WhatsApp Cloud API) is at the bottom, off until the owner sets it up.
 */
export const Route = createFileRoute("/admin/price-alerts")({
  head: () => ({ meta: [{ title: "Price Alerts | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminPriceAlerts,
});

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const FILTERS: { key: PriceChangeStatus | "all"; label: string }[] = [
  { key: "new", label: "Not shared yet" },
  { key: "shared", label: "Shared" },
  { key: "skipped", label: "Skipped" },
  { key: "all", label: "All" },
];
const chip = (on: boolean) => cn("rounded-full border px-3 py-1 text-xs font-semibold", on ? "border-navy bg-navy text-white" : "border-border bg-white text-navy hover:border-gold");

function AdminPriceAlerts() {
  const { user } = useApp();
  const { branches } = useBranches();
  const site = useSiteDetails();
  const byName = user?.name ?? "Admin";
  const [changes, setChanges] = useState<PriceChange[] | null>(null);
  const [subscribers, setSubscribers] = useState<PriceAlertSubscriber[]>([]);
  const [messages, setMessages] = useState<PriceAlertMessageLog[]>([]);
  const [partners, setPartners] = useState<PricePartner[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<PriceChangeStatus | "all">("new");
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<PriceAlertSetup | null>(null);
  const [draft, setDraft] = useState("");
  const [edited, setEdited] = useState(false);

  useEffect(() => {
    let live = true;
    const read = () => {
      void Promise.allSettled([listPriceChanges(), listPriceAlertSubscribers(), listPriceAlertMessages(), listPricePartners()]).then(([c, s, m, p]) => {
        if (!live) return;
        if (c.status === "fulfilled") { setChanges(c.value); setFailed(null); } else { setChanges([]); setFailed(c.reason instanceof Error ? c.reason.message : String(c.reason)); }
        if (s.status === "fulfilled") setSubscribers(s.value);
        if (m.status === "fulfilled") setMessages(m.value);
        if (p.status === "fulfilled") setPartners(p.value);
      });
    };
    read();
    const stop = onPriceAlertsChanged(read);
    return () => { live = false; stop(); };
  }, []);

  // At first, every change not shared yet is ticked.
  useEffect(() => {
    if (changes && picked === null) setPicked(new Set(changes.filter((c) => c.status === "new").map((c) => c.id)));
  }, [changes, picked]);

  const godowns: PriceGodown[] = useMemo(
    () => branches.map((b) => ({ id: b.id, name: b.name, city: b.city, active: b.active, hasPriceList: Boolean(b.zohoPricebookId) })),
    [branches],
  );
  const chosen = useMemo(() => (changes ?? []).filter((c) => picked?.has(c.id)), [changes, picked]);
  const message = useMemo(() => priceAlertMessage({ changes: chosen, godowns, siteUrl: SITE_URL, now: new Date() }), [chosen, godowns]);
  useEffect(() => { setDraft(message); setEdited(false); }, [message]);

  const headOfficePhone = setup?.settings.headOfficePhone || setup?.companyPhone || site.phone || "";
  const recipients = useMemo(
    () => priceRecipients({ changes: chosen, godowns, subscribers, partners, headOfficePhone, settings: { toHeadOffice: true, toPartners: true, toCustomers: true } }),
    [chosen, godowns, subscribers, partners, headOfficePhone],
  );
  const textFor = (recipient: PriceRecipient) => (edited
    ? draft
    : priceAlertMessage({ changes: recipient.changes, godowns, siteUrl: SITE_URL, now: new Date(), greetingName: recipient.kind === "customer" ? recipient.name : undefined }));
  const lastShare = (phone: string) => {
    const number = whatsappNumber(phone);
    const ids = new Set(chosen.map((c) => c.id));
    return messages.find((m) => whatsappNumber(m.phone) === number && m.changeIds.some((id) => ids.has(id)));
  };

  const list = (changes ?? []).filter((c) => filter === "all" || c.status === filter);
  const waiting = (changes ?? []).filter((c) => c.status === "new");
  const activeSubscribers = subscribers.filter((s) => s.active);
  const weekAgo = Date.now() - 7 * 86_400_000;
  const sharedThisWeek = messages.filter((m) => Date.parse(m.createdAt) > weekAgo && m.status !== "failed").length;

  const toggle = (id: number, on: boolean) => setPicked((current) => {
    const next = new Set(current ?? []);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const mark = async (status: PriceChangeStatus) => {
    if (!chosen.length) { toast.error("Tick the price changes first"); return; }
    setBusy(true);
    try {
      await setPriceChangeStatus(chosen.map((c) => c.id), status, byName);
      toast.success(status === "skipped" ? "Skipped" : status === "shared" ? "Marked shared" : "Back to not shared");
      setPicked(new Set());
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };
  const logShare = (input: { kind: PriceRecipient["kind"] | "group"; name: string; phone: string; text: string; subscriberId?: string | null; changeIds: number[] }) => {
    void logPriceAlertShare({ changeIds: input.changeIds, kind: input.kind, name: input.name, phone: input.phone, message: input.text, subscriberId: input.subscriberId ?? null, byName })
      .catch((error: unknown) => toast.error("WhatsApp opened, but it was not written down", { description: error instanceof Error ? error.message : String(error) }));
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Price Alerts" subtitle="Tell customers, partners and the head office on WhatsApp when prices change">
      {failed && (
        <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {`The price changes could not be read (${failed}). If this is new, the database change for price alerts has not been applied yet.`}
        </p>
      )}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Not shared yet" value={String(waiting.length)} description="Price changes nobody was told about" icon={Tags} highlight={waiting.length > 0} onClick={() => setFilter("new")} />
        <StatCard label="Customers who agreed" value={String(activeSubscribers.length)} description="Get price messages on WhatsApp" icon={Users} onClick={() => document.getElementById("price-subscribers")?.scrollIntoView({ behavior: "smooth" })} />
        <StatCard label="Shared in 7 days" value={String(sharedThisWeek)} description="WhatsApp messages opened or sent" icon={MessageCircle} onClick={() => document.getElementById("price-messages")?.scrollIntoView({ behavior: "smooth" })} />
        <StatCard label="Automatic WhatsApp" value={setup?.settings.auto ? "On" : "Off"} description={setup?.ready ? "Server keys set" : "Not set up yet"} icon={Zap} onClick={() => document.getElementById("automatic-whatsapp")?.scrollIntoView({ behavior: "smooth" })} />
      </div>

      <Panel
        title="1. Price changes"
        action={
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
            {FILTERS.map((option) => (
              <button key={option.key} type="button" onClick={() => setFilter(option.key)} aria-pressed={filter === option.key} className={chip(filter === option.key)}>{option.label}</button>
            ))}
          </div>
        }
      >
        <p className="mb-3 text-xs text-slate">Every change of a selling price is listed here by itself: your edits, the Zoho price sync and the pricing sheet. Tick the ones to tell people about.</p>
        {changes === null ? (
          <p className="text-sm text-slate">Loading…</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-slate">{filter === "new" ? "No price change is waiting. When a price changes, it appears here." : "None."}</p>
        ) : (
          <ul className="divide-y divide-border">
            {list.map((change) => {
              const move = priceMove(change);
              const where = godownLabel(godownsOfChange(change, godowns));
              return (
                <li key={change.id} className="flex items-start gap-3 py-3">
                  <input type="checkbox" checked={Boolean(picked?.has(change.id))} onChange={(e) => toggle(change.id, e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[#1f4d3a]" aria-label={`Tick ${change.productName}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-navy">
                      <Link to="/admin/products/$id" params={{ id: change.productId }} className="hover:text-gold">{change.productName || change.productId}</Link>
                      <span className={cn("ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold", change.status === "new" ? "bg-amber-100 text-amber-900" : change.status === "shared" ? "bg-emerald-100 text-emerald-800" : "bg-stone-100 text-stone-600")}>
                        {PRICE_STATUS_LABEL[change.status]}
                      </span>
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
                      <span className="text-slate line-through">{rupeeText(change.oldPrice)}</span>
                      <span className="font-bold text-navy">{rupeeText(change.newPrice)}</span>
                      <span className={cn("inline-flex items-center gap-0.5 text-xs font-bold", move.direction === "down" ? "text-emerald-700" : "text-red-700")}>
                        {move.direction === "down" ? <ArrowDownRight className="h-3.5 w-3.5" aria-hidden /> : <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />}
                        {rupeeText(Math.abs(move.diff))} ({move.percent}%)
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate">
                      {where ? `${where} · ` : change.branchId ? "" : "Godowns without a Zoho price list · "}
                      {PRICE_SOURCE_LABEL[change.source]}{change.changedByName && change.source !== "zoho" ? ` (${change.changedByName})` : ""} · {when(change.changedAt)}
                      {change.status !== "new" && change.handledByName ? ` · ${PRICE_STATUS_LABEL[change.status]} by ${change.handledByName}${change.handledAt ? `, ${when(change.handledAt)}` : ""}` : ""}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="text-xs font-semibold text-navy">{`${chosen.length} ticked`}</span>
          <button type="button" onClick={() => setPicked(new Set(waiting.map((c) => c.id)))} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold">Tick all not shared</button>
          <button type="button" onClick={() => setPicked(new Set())} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold">Clear</button>
          <button type="button" disabled={busy || !chosen.length} onClick={() => void mark("skipped")} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">Skip (no message)</button>
          <button type="button" disabled={busy || !chosen.length} onClick={() => void mark("shared")} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">Mark shared</button>
          <button type="button" disabled={busy || !chosen.length} onClick={() => void mark("new")} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">Not shared again</button>
        </div>
      </Panel>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Panel title="2. Message">
          {chosen.length === 0 ? (
            <p className="text-sm text-slate">Tick one or more price changes above.</p>
          ) : (
            <>
              <Textarea value={draft} onChange={(e) => { setDraft(e.target.value); setEdited(true); }} rows={Math.min(14, draft.split("\n").length + 1)} className="font-mono text-xs" aria-label="Message" />
              <p className="mt-1 text-[11px] text-slate">
                {edited ? "Your words go to everyone below." : "Each customer gets only their godown's prices, with their name. Change the words here to send the same text to all."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href={whatsappShareLink(null, draft)} target="_blank" rel="noopener noreferrer"
                  onClick={() => logShare({ kind: "group", name: "WhatsApp group or broadcast list", phone: "", text: draft, changeIds: chosen.map((c) => c.id) })}
                  className="inline-flex h-10 items-center gap-1.5 rounded-md bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <UsersRound className="h-4 w-4" aria-hidden /> Share to a WhatsApp group
                </a>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(draft).then(() => toast.success("Message copied"))} className="inline-flex h-10 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold">
                  <Copy className="h-3.5 w-3.5" aria-hidden /> Copy
                </button>
              </div>
              <p className="mt-2 text-[11px] text-slate">The group button opens WhatsApp's own list: pick a group or a broadcast list there.</p>
            </>
          )}
        </Panel>

        <Panel title="3. Send to each person">
          {chosen.length === 0 ? (
            <p className="text-sm text-slate">Tick one or more price changes above.</p>
          ) : recipients.length === 0 ? (
            <p className="text-sm text-slate">Nobody to send to yet: add the head office number below, or customers who agreed.</p>
          ) : (
            <ul className="divide-y divide-border">
              {recipients.map((recipient) => {
                const text = textFor(recipient);
                const done = lastShare(recipient.phone);
                return (
                  <li key={recipient.key} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-navy">{recipient.name}</p>
                      <p className="text-xs text-slate">
                        {RECIPIENT_LABEL[recipient.kind]} · <span className="font-mono">{recipient.phone}</span> · {recipient.changes.length} {recipient.changes.length === 1 ? "price" : "prices"}
                        {done ? <span className="text-emerald-700"> · Opened {when(done.createdAt)} by {done.sentByName}</span> : null}
                      </p>
                    </div>
                    <a
                      href={whatsappShareLink(recipient.phone, text)} target="_blank" rel="noopener noreferrer"
                      onClick={() => logShare({ kind: recipient.kind, name: recipient.name, phone: recipient.phone, text, subscriberId: recipient.subscriberId, changeIds: recipient.changes.map((c) => c.id) })}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-emerald-600/40 bg-emerald-50 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      aria-label={`WhatsApp ${recipient.name}`}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden /> WhatsApp
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-[11px] text-slate">Each button opens a chat with the message ready; press send in WhatsApp. Customers only get messages if they agreed.</p>
        </Panel>
      </div>

      <WhatsappGroupPanel />

      <SubscribersPanel subscribers={subscribers} godowns={godowns} byName={byName} />

      <Panel id="price-messages" title="Messages shared or sent" className="mt-6">
        {messages.length === 0 ? (
          <p className="text-sm text-slate">None yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {messages.slice(0, 50).map((m) => (
              <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="font-semibold text-navy">{m.recipientName || RECIPIENT_LABEL[m.recipientKind]}</span>
                  <span className="text-xs text-slate"> · {RECIPIENT_LABEL[m.recipientKind]}{m.phone ? <> · <span className="font-mono">{m.phone}</span></> : null} · {m.changeIds.length} {m.changeIds.length === 1 ? "price" : "prices"}</span>
                  {m.status === "failed" && <span className="block text-xs text-red-700">{m.detail}</span>}
                </span>
                <span className="text-xs text-slate">
                  <span className={cn("font-semibold", m.status === "failed" ? "text-red-700" : "text-emerald-700")}>
                    {m.channel === "whatsapp_api" ? (m.status === "sent" ? "Sent automatically" : "Automatic: failed") : "WhatsApp opened"}
                  </span>{" "}
                  · {m.sentByName} · {when(m.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <PriceAlertAutoPanel onSetup={setSetup} />
    </PanelLayout>
  );
}

function SubscribersPanel({ subscribers, godowns, byName }: { subscribers: PriceAlertSubscriber[]; godowns: PriceGodown[]; byName: string }) {
  const [show, setShow] = useState<"active" | "stopped">("active");
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [branchId, setBranchId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const godownName = useCallback((id: string | null) => (id ? godownLabel(godowns.filter((g) => g.id === id)) : ""), [godowns]);

  const search = q.trim().toLowerCase();
  const list = subscribers
    .filter((s) => (show === "active" ? s.active : !s.active))
    .filter((s) => !search || s.name.toLowerCase().includes(search) || s.phone.includes(search));

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim().length < 2) { setProblem("Enter the customer's name"); return; }
    if (!indianMobileOf(phone)) { setProblem("Enter a valid 10-digit mobile number"); return; }
    if (note.trim().length < 3) { setProblem("Write how the customer agreed (for example: said yes on the phone)"); return; }
    setBusy(true); setProblem(null);
    try {
      await addPriceAlertSubscriber({ name, phone, branchId: branchId || null, consentNote: note, byName });
      toast.success(`${name.trim()} will get price messages`);
      setName(""); setPhone(""); setNote("");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const flip = async (subscriber: PriceAlertSubscriber) => {
    const reason = subscriber.active ? window.prompt(`Why stop ${subscriber.name}'s price messages?`, "Replied STOP") : "";
    if (subscriber.active && reason === null) return;
    setBusy(true);
    try {
      await setPriceAlertSubscriber(subscriber.id, !subscriber.active, reason ?? "", byName);
      toast.success(subscriber.active ? "Stopped" : "Started again");
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      id="price-subscribers"
      title="Customers who get price messages"
      className="mt-6"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or mobile" className="h-9 w-48" />
          <div role="group" aria-label="Show" className="flex gap-1">
            <button type="button" onClick={() => setShow("active")} aria-pressed={show === "active"} className={chip(show === "active")}>Getting messages</button>
            <button type="button" onClick={() => setShow("stopped")} aria-pressed={show === "stopped"} className={chip(show === "stopped")}>Stopped</button>
          </div>
        </div>
      }
    >
      <p className="mb-3 text-xs text-slate">Customers join on a product page (Get price updates on WhatsApp) or in their account. Add one here only when they agreed in person or on the phone. If someone replies STOP, stop them here.</p>
      {list.length === 0 ? (
        <p className="text-sm text-slate">{show === "active" ? "Nobody yet." : "None."}</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.slice(0, 200).map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-navy">{s.name} <span className="font-mono text-xs font-normal text-slate">{s.phone}</span></p>
                <p className="text-xs text-slate">
                  {s.source === "admin" ? "Added by admin" : s.source === "account" ? "In their account" : "On the website"}
                  {godownName(s.branchId) ? ` · ${godownName(s.branchId)}` : ""} · agreed {when(s.consentAt)}
                  {s.consentNote ? ` · ${s.consentNote}` : ""}
                  {!s.active && s.stoppedAt ? ` · stopped ${when(s.stoppedAt)}${s.stoppedByName ? ` by ${s.stoppedByName}` : ""}${s.stopReason ? `: ${s.stopReason}` : ""}` : ""}
                </p>
              </div>
              <button type="button" disabled={busy} onClick={() => void flip(s)} className="h-8 rounded-md border border-border px-3 text-xs font-semibold text-navy hover:border-gold disabled:opacity-50">
                {s.active ? "Stop" : "Start again"}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="mt-4 grid gap-2 rounded-lg border border-border bg-ivory/50 p-3 sm:grid-cols-2" noValidate>
        <p className="text-xs font-semibold text-navy sm:col-span-2">Add a customer who agreed</p>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" maxLength={80} className="h-10" aria-label="Name" />
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" inputMode="tel" maxLength={16} className="h-10" aria-label="Mobile" />
        <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="h-10 rounded-md border border-input bg-white px-2 text-sm" aria-label="Godown">
          <option value="">Any godown</option>
          {godowns.filter((g) => g.active !== false).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="How they agreed (e.g. said yes on the phone)" maxLength={150} className="h-10" aria-label="How they agreed" />
        {problem && <p role="alert" className="text-xs font-semibold text-danger sm:col-span-2">{problem}</p>}
        <button type="submit" disabled={busy} className="h-10 rounded-md bg-navy px-4 text-xs font-bold text-white hover:bg-midnight disabled:opacity-50 sm:col-span-2 sm:justify-self-start">Add</button>
      </form>
    </Panel>
  );
}
