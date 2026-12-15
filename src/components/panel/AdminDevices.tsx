import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Ban, CheckCircle2, KeyRound, Laptop, Pencil, RefreshCw, RotateCcw, Save, ShieldAlert, Trash2, X } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignOutButton, SignOutConfirm } from "@/components/panel/AdminSignOut";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE, STATIC_DEMO_OTP } from "@/lib/demo-mode";
import {
  DEVICE_LIMIT_MAX, cleanCode, codeReady, deviceTitle, limitSummary, listAdminDevices, longestUnused, manageAdminDevice, maskEmail,
  parseDeviceLimit, placeText, refusalWords, setAdminDeviceLimit, swapInAdminDevice, type AdminDevice, type DeviceRefusal, type SignOutTarget,
} from "@/lib/admin-devices";
import { cn } from "@/lib/utils";

/*
 * Admin devices (client, 15 Dec 2026): "in how many devices this admin portal can be accessible also need to be set
 * accurately by admin". Settings › Security holds the limit and the list (rename, remove, allow again, forget); a device
 * that is not on the list sees AdminDeviceRefused on the admin login page, where it can take an allowed device's place
 * with a code sent to the login email. The rules are in the database (migration 20261215200000_admin_device_limit.sql).
 */

const time = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";

function Badge({ tone, children }: { tone: "green" | "slate" | "red" | "gold"; children: React.ReactNode }) {
  const tones = {
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    slate: "border-border bg-muted/50 text-slate",
    red: "border-red-200 bg-red-50 text-red-700",
    gold: "border-gold/40 bg-gold/10 text-navy",
  };
  return <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-bold", tones[tone])}>{children}</span>;
}

/** One device on the list, with what can be done to it. */
function DeviceRow({ device, busy, onAction, onSignOut }: {
  device: AdminDevice; busy: boolean; onAction: (action: "rename" | "remove" | "allow" | "forget", device: AdminDevice, name?: string) => void;
  onSignOut: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(device.name);
  const removed = Boolean(device.removed_at);
  return (
    <li className={cn("rounded-lg border bg-white p-3 text-sm shadow-sm", removed ? "border-red-100 bg-red-50/30" : device.this_device ? "border-emerald-200" : "border-border")}
      data-admin-device={device.id} data-device-state={removed ? "removed" : "allowed"}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); onAction("rename", device, name); setRenaming(false); }}>
              <Input autoFocus value={name} maxLength={60} placeholder={device.device || "Name this device"} onChange={(event) => setName(event.target.value)}
                className="h-8 w-56" aria-label="Device name" data-device-name-input="" />
              <Button type="submit" size="sm" className="h-8 bg-navy text-white hover:bg-navy/90" disabled={busy}><Save className="mr-1 h-3.5 w-3.5" /> Save</Button>
              <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => { setName(device.name); setRenaming(false); }}><X className="h-3.5 w-3.5" /></Button>
            </form>
          ) : (
            <p className="flex flex-wrap items-center gap-2 font-semibold text-navy">
              <Laptop className="h-4 w-4 text-gold" />
              <span data-device-title="">{deviceTitle(device)}</span>
              {device.this_device && <Badge tone="green">This device</Badge>}
              {removed ? <Badge tone="red">Removed</Badge> : device.signed_in ? <Badge tone="gold">Signed in</Badge> : <Badge tone="slate">Signed out</Badge>}
            </p>
          )}
          <p className="mt-1 text-xs text-slate">
            {[device.name ? device.device : "", device.email ?? "", `first used ${time(device.first_seen)}`, `last used ${time(device.last_seen)}`,
              device.last_ip ? `from ${[placeText(device.place), device.last_ip].filter(Boolean).join(" · ")}` : ""]
              .filter(Boolean).join(" · ")}
          </p>
          {removed && <p className="mt-1 text-xs font-semibold text-red-700">{`${device.removed_by || "Removed"} · ${time(device.removed_at)}`}</p>}
          {!removed && !device.signed_in && device.signed_out_by && (
            <p className="mt-1 text-xs font-semibold text-red-700" data-device-signed-out="">{`Signed out by ${device.signed_out_by} at ${time(device.signed_out_at)}`}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {!renaming && <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => setRenaming(true)} data-device-rename=""><Pencil className="mr-1 h-3.5 w-3.5" /> Name</Button>}
          {!removed && !device.this_device && device.signed_in && (
            <SignOutButton label="Sign out now" disabled={busy} onClick={onSignOut} data-signout-device={device.id} />
          )}
          {!removed && !device.this_device && (
            <Button size="sm" variant="outline" className="h-8 text-danger" disabled={busy} onClick={() => onAction("remove", device)} data-device-remove="">
              <Ban className="mr-1 h-3.5 w-3.5" /> Remove
            </Button>
          )}
          {removed && (
            <>
              <Button size="sm" variant="outline" className="h-8" disabled={busy} onClick={() => onAction("allow", device)} data-device-allow="">
                <RotateCcw className="mr-1 h-3.5 w-3.5" /> Allow again
              </Button>
              <Button size="sm" variant="ghost" className="h-8 text-slate" disabled={busy} onClick={() => onAction("forget", device)} data-device-forget="">
                <Trash2 className="mr-1 h-3.5 w-3.5" /> Forget
              </Button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/** Settings › Security: how many devices may use the admin portal, and the devices on the list. */
export function AdminDevicesSettings() {
  const [limit, setLimit] = useState(0);
  const [limitText, setLimitText] = useState("0");
  const [devices, setDevices] = useState<AdminDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState("");
  const [signOut, setSignOut] = useState<SignOutTarget | null>(null);
  // A limit typed but not saved yet stays when the list reloads (after a remove, say).
  const typed = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const listed = await listAdminDevices();
      setDevices(listed.devices);
      setLimit(listed.limit);
      if (!typed.current) setLimitText(String(listed.limit));
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load the devices");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const allowed = devices.filter((d) => !d.removed_at);
  const removed = devices.filter((d) => d.removed_at);
  // Per login: the busiest login decides whether a limit fits (there is usually one admin login).
  const inUse = useMemo(() => {
    const byLogin = new Map<string, number>();
    for (const d of allowed) byLogin.set(d.email ?? "", (byLogin.get(d.email ?? "") ?? 0) + 1);
    return Math.max(0, ...byLogin.values());
  }, [allowed]);

  const save = async () => {
    const next = parseDeviceLimit(limitText);
    if (next === null) { toast.error(`Enter a whole number from 0 to ${DEVICE_LIMIT_MAX.toLocaleString("en-IN")} (0 = no limit)`); return; }
    if (next > 0 && next < inUse) {
      toast.error(`This login is on ${inUse} devices`, { description: `Remove ${inUse - next} of them first, or set the limit to at least ${inUse}.` });
      return;
    }
    if (next > 0 && !window.confirm(`Only the ${next === 1 ? "device" : `${next} devices`} on this list will be able to use the admin portal. Any other browser signed in to the admin portal now is signed out. Continue?`)) return;
    setSaving(true);
    try {
      const done = await setAdminDeviceLimit(next);
      typed.current = false;
      toast.success(next === 0 ? "No limit on admin devices" : `Up to ${next} device${next === 1 ? "" : "s"} per admin login`, {
        description: next === 0 ? "Every device that signs in with the right password comes in (removed devices stay out)."
          : done.signedOut ? `${done.signedOut} other sign-in${done.signedOut === 1 ? " was" : "s were"} ended.` : "Every other device is refused, even with the right password.",
      });
      void load();
    } catch (cause) {
      toast.error("Could not save the device limit", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const act = async (action: "rename" | "remove" | "allow" | "forget", device: AdminDevice, name = "") => {
    const title = deviceTitle(device);
    if (action === "remove" && !window.confirm(`Remove ${title}? It is signed out at once and cannot open the admin portal until it is allowed again.`)) return;
    if (action === "forget" && !window.confirm(`Forget ${title}? It leaves the list; if it signs in again it counts as a new device.`)) return;
    setBusy(device.id);
    try {
      await manageAdminDevice(action, device.id, name);
      toast.success(action === "rename" ? "Name saved" : action === "remove" ? `${title} removed and signed out` : action === "allow" ? `${title} can sign in again` : `${title} forgotten`);
      void load();
    } catch (cause) {
      toast.error("Could not change that device", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy("");
    }
  };

  return (
    <Panel title="Devices allowed to use the admin portal">
      <div className="grid gap-4 xl:max-w-3xl" data-admin-devices="">
        <p className="text-sm text-slate">
          How many devices (a phone, a laptop, a browser) can use the admin portal with the same login. 0 = no limit.
          The devices on the list keep their places; any other device is refused even with the right password, unless it
          takes the place of one of them with a code sent to the login email. Clearing a browser&apos;s site data makes it a new device.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="admin-device-limit">Devices per admin login</Label>
            <Input id="admin-device-limit" type="number" inputMode="numeric" min={0} max={DEVICE_LIMIT_MAX} step={1} className="w-40"
              value={limitText} onChange={(event) => { typed.current = true; setLimitText(event.target.value); }} data-device-limit-input="" />
          </div>
          <Button className="bg-navy text-white hover:bg-navy/90" disabled={saving || loading || Boolean(loadError)} onClick={() => void save()} data-device-limit-save="">
            <Save className="mr-1 h-4 w-4" /> {saving ? "Saving…" : "Save limit"}
          </Button>
          {!loading && !loadError && (
            <span className={cn("rounded-full border px-3 py-1 text-xs font-bold", limit > 0 && inUse >= limit ? "border-amber-200 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-800")}
              data-device-summary="">
              {limitSummary(limit, inUse)}
            </span>
          )}
        </div>
        <div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-navy">{loading ? "Devices…" : `On the list (${allowed.length})`}</p>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}><RefreshCw className={loading ? "mr-1 h-3.5 w-3.5 animate-spin" : "mr-1 h-3.5 w-3.5"} /> Refresh</Button>
          </div>
          {loadError ? (
            <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              {`Could not load the devices: ${loadError}. If this is new, run the SQL file 20261215200000_admin_device_limit.sql in Supabase first.`}
            </p>
          ) : (
            <>
              <ul className="mt-2 space-y-2">
                {allowed.map((device) => (
                  <DeviceRow key={device.id} device={device} busy={busy === device.id} onAction={(a, d, n) => void act(a, d, n)}
                    onSignOut={() => setSignOut({ kind: "device", id: device.id, login: device.email ?? "", device: deviceTitle(device), town: placeText(device.place) })} />
                ))}
                {!loading && allowed.length === 0 && <li className="text-sm text-slate">No device has opened the admin portal since this was switched on.</li>}
              </ul>
              {removed.length > 0 && (
                <>
                  <p className="mt-4 text-sm font-bold text-navy">{`Removed (${removed.length})`}</p>
                  <ul className="mt-2 space-y-2">
                    {removed.map((device) => <DeviceRow key={device.id} device={device} busy={busy === device.id} onAction={(a, d, n) => void act(a, d, n)} onSignOut={() => undefined} />)}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </div>
      <SignOutConfirm target={signOut} onClose={() => setSignOut(null)} onDone={() => void load()} />
    </Panel>
  );
}

/**
 * On the admin login page when this device is not on the list: why, the allowed devices, and taking the place of one
 * of them with a code sent to the login email. `onDone` gets the signed-in admin's id.
 */
export function AdminDeviceRefused({ refusal, email: knownEmail, onDone, onBack }: {
  refusal: DeviceRefusal; email: string; onDone: (userId: string) => void; onBack: () => void;
}) {
  const words = refusalWords(refusal);
  // Signed out (by another admin, Log out, or a password change): the device is still allowed, it only signs in again.
  const signedOut = refusal.reason === "signed-out";
  const [swapId, setSwapId] = useState(() => longestUnused(refusal.devices)?.id ?? "");
  const [email, setEmail] = useState(knownEmail);
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"" | "send" | "verify">("");
  const [problem, setProblem] = useState("");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (again <= 0) return;
    const timer = window.setTimeout(() => setAgain((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [again]);
  const chosen = refusal.devices.find((d) => d.id === swapId);

  const send = async () => {
    const to = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { setProblem("Enter the admin login email"); return; }
    if (!chosen) { setProblem("Pick the device this one replaces"); return; }
    setBusy("send"); setProblem("");
    try {
      if (!STATIC_DATA_MODE) {
        const { error } = await supabase.auth.signInWithOtp({ email: to, options: { shouldCreateUser: false } });
        if (error) throw new Error(/rate|seconds/i.test(error.message) ? "A code was sent a moment ago. Wait a minute, then send again." : error.message);
      }
      setSentTo(to); setCode(""); setAgain(60);
      toast.success("Code sent", { description: STATIC_DATA_MODE ? `Preview: use ${STATIC_DEMO_OTP.email}. No email was sent.` : `Check ${maskEmail(to)} for the code.` });
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not send the code");
    } finally {
      setBusy("");
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!codeReady(code) || !chosen) return;
    setBusy("verify"); setProblem("");
    try {
      let userId = "";
      if (STATIC_DATA_MODE) {
        if (code !== STATIC_DEMO_OTP.email) throw new Error("That code is not right");
        userId = "demo-admin";
      } else {
        const { data, error } = await supabase.auth.verifyOtp({ email: sentTo, token: code, type: "email" });
        if (error || !data.user) throw new Error(error && /expired|invalid/i.test(error.message) ? "That code is not right or has expired. Send a new one." : error?.message ?? "Could not check the code");
        userId = data.user.id;
      }
      try {
        const done = await swapInAdminDevice(chosen.id);
        toast.success("This device is on the list now", { description: `${done.ok && done.swapped ? done.swapped : deviceTitle(chosen)} was signed out; this device took its place.` });
      } catch (cause) {
        if (!STATIC_DATA_MODE) await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        throw cause;
      }
      onDone(userId);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not use this device");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4" data-device-refused={refusal.reason}>
      <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4">
        <p className="flex items-center gap-2 font-bold text-amber-900"><ShieldAlert className="h-5 w-5 shrink-0" /> {words.title}</p>
        <p className="mt-1.5 text-sm leading-relaxed text-amber-950">{words.body}</p>
      </div>
      {signedOut && (
        <button type="button" onClick={onBack} data-device-sign-in-again=""
          className="flex w-full items-center justify-center gap-2 rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight">
          <KeyRound className="h-4 w-4" /> Sign in again
        </button>
      )}
      {!signedOut && refusal.devices.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-xs font-semibold text-charcoal">Allowed devices · pick the one this device replaces</legend>
          {refusal.devices.map((device) => (
            <label key={device.id} className={cn("flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors",
              swapId === device.id ? "border-navy bg-navy/5" : "border-border bg-white hover:border-gold")} data-device-choice={device.id}>
              <input type="radio" name="swap-device" className="mt-1" checked={swapId === device.id} onChange={() => setSwapId(device.id)} />
              <span className="min-w-0">
                <span className="block font-semibold text-navy">{deviceTitle(device)}</span>
                <span className="block text-xs text-slate">{[device.name ? device.device : "", `last used ${time(device.last_seen)}`].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
          ))}
          <p className="text-[11px] text-slate">The one unused the longest is picked first. It is signed out at once.</p>
        </fieldset>
      )}
      {!signedOut && refusal.devices.length === 0 && (
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm text-slate">No device is on the list right now. Sign in again: this device then takes a free place.</p>
      )}
      {!signedOut && refusal.devices.length > 0 && !sentTo && (
        <div className="space-y-2">
          {!knownEmail && (
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-charcoal">Admin login email</span>
              <Input type="email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} data-device-email="" />
            </label>
          )}
          <button type="button" disabled={busy !== "" || !chosen} onClick={() => void send()} data-device-send-code=""
            className="flex w-full items-center justify-center gap-2 rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60">
            <KeyRound className="h-4 w-4" /> {busy === "send" ? "Sending…" : `Send a code to ${maskEmail(email || "the login email")}`}
          </button>
        </div>
      )}
      {sentTo && (
        <form onSubmit={(event) => void verify(event)} className="space-y-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-charcoal">{`Code sent to ${maskEmail(sentTo)}`}</span>
            <Input value={code} inputMode="numeric" autoComplete="one-time-code" onChange={(event) => setCode(cleanCode(event.target.value))}
              className="h-12 text-center text-lg font-bold tracking-[0.3em]" data-device-code="" />
          </label>
          <button type="submit" disabled={busy !== "" || !codeReady(code)} data-device-use=""
            className="flex w-full items-center justify-center gap-2 rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60">
            <CheckCircle2 className="h-4 w-4" /> {busy === "verify" ? "Checking…" : `Use this device instead of ${chosen ? deviceTitle(chosen) : "it"}`}
          </button>
          <button type="button" disabled={again > 0 || busy !== ""} onClick={() => void send()} className="w-full text-xs font-semibold text-gold underline disabled:text-slate disabled:no-underline">
            {again > 0 ? `Send again in ${again}s` : "Send the code again"}
          </button>
        </form>
      )}
      {problem && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700" data-device-problem="">{problem}</p>}
      {!signedOut && <button type="button" onClick={onBack} className="w-full text-xs font-semibold text-navy underline" data-device-back="">Back to sign in</button>}
    </div>
  );
}
