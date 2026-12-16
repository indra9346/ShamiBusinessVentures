import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Crosshair, ExternalLink, History, Laptop, MapPin, RefreshCw, Smartphone, X } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Button } from "@/components/ui/button";
import { SignOutButton, SignOutConfirm } from "@/components/panel/AdminSignOut";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import {
  accuracyText, canAskLocation, deviceStatus, deviceTitle, eventWords, limitSummary, listAdminActivity, locationAnswer, lookUpPlacesNow, mapLink,
  placeText, setLocationAnswer, shareThisDeviceLocation, type ActivityDevice, type ActivityEvent, type ActivityLogin, type AdminActivity,
  type SignOutTarget,
} from "@/lib/admin-devices";
import { cn } from "@/lib/utils";

/*
 * Where the admin portal is used (client, 15 Dec 2026: "in which location in which device the all admin accounts are
 * getting accessed with geolocation and device name ... who access from where"). Every admin login with its devices
 * (like seats in a team), the town of each device's internet address, the exact place a device shared, and the last
 * 50 sign-ins, refusals and changes. The rules and the history are in the database
 * (20261215200000_admin_device_limit.sql, 20261215210000_admin_device_places.sql); the towns are looked up by the
 * website's server. Any signed-in device of any admin login can be signed out from here at once, or every device of a
 * login (20261215230000_admin_signout_email.sql).
 */

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—";
const isPhone = (label: string) => /phone|iPhone|Android|iPad|tablet/i.test(label);

function Chip({ tone, children }: { tone: "green" | "slate" | "red" | "gold"; children: React.ReactNode }) {
  const tones = {
    green: "border-emerald-200 bg-emerald-50 text-emerald-800",
    slate: "border-border bg-muted/50 text-slate",
    red: "border-red-200 bg-red-50 text-red-700",
    gold: "border-gold/40 bg-gold/10 text-navy",
  };
  return <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-bold", tones[tone])}>{children}</span>;
}

/** "Office Admin (owner@grainbazar.com)", or the email alone. */
const loginLabel = (login: Pick<ActivityLogin, "name" | "email">) => (login.name ? `${login.name} (${login.email})` : login.email);

function DevicePlace({ device, onShare, sharing, onSignOut }: { device: ActivityDevice; onShare: () => void; sharing: boolean; onSignOut: () => void }) {
  const Icon = isPhone(device.device) ? Smartphone : Laptop;
  const removed = Boolean(device.removed_at);
  const status = deviceStatus(device, Date.now());
  const town = placeText(device.place);
  return (
    <li className={cn("rounded-lg border bg-white p-3 text-sm", removed ? "border-red-100 bg-red-50/30" : device.this_device ? "border-emerald-200" : "border-border")}
      data-place-device={device.id}>
      <p className="flex flex-wrap items-center gap-2 font-semibold text-navy">
        <Icon className="h-4 w-4 shrink-0 text-gold" />
        <span data-place-title="">{deviceTitle(device)}</span>
        {device.this_device && <Chip tone="green">This device</Chip>}
        {status === "removed" ? <Chip tone="red">Removed</Chip> : status === "open" ? <Chip tone="green">Open now</Chip>
          : status === "signed-in" ? <Chip tone="gold">Signed in</Chip> : <Chip tone="slate">Signed out</Chip>}
      </p>
      {device.name && <p className="mt-0.5 text-xs text-slate">{device.device}</p>}
      <p className="mt-1.5 flex items-start gap-1.5 text-xs text-charcoal" data-device-place="">
        <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate" />
        <span>
          {town ? <span className="font-semibold">{town}</span>
            : <span className="text-slate">{device.place ? "Town not known" : device.last_ip ? "Town not looked up yet" : "No internet address yet"}</span>}
          {device.last_ip && <span className="text-slate">{` · internet address ${device.last_ip}`}</span>}
          {device.place?.network && <span className="text-slate">{` · ${device.place.network}`}</span>}
        </span>
      </p>
      {device.geo ? (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-charcoal" data-device-exact="">
          <Crosshair className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
          <span>
            <span className="font-semibold">{`Exact place: ${device.geo.label || `${device.geo.lat.toFixed(4)}, ${device.geo.lng.toFixed(4)}`}`}</span>
            <span className="text-slate">{[accuracyText(device.geo.accuracy_m), `shared ${when(device.geo.at)}`].filter(Boolean).map((part) => ` · ${part}`).join("")}</span>
            {" · "}
            <a href={mapLink(device.geo.lat, device.geo.lng)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-gold underline" data-device-map="">
              Open map <ExternalLink className="h-3 w-3" />
            </a>
          </span>
        </p>
      ) : (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate">
          <Crosshair className="h-3.5 w-3.5 shrink-0" />
          {device.this_device && !removed ? (
            <Button size="sm" variant="outline" className="h-7" disabled={sharing} onClick={onShare} data-share-location="">
              {sharing ? "Finding this device…" : "Share this device's exact place"}
            </Button>
          ) : (
            <span>No exact place: it is shown once someone on that device presses Share (the browser asks first).</span>
          )}
        </p>
      )}
      <p className="mt-1 text-xs text-slate">{`Last used ${when(device.last_seen)} · first used ${when(device.first_seen)}${removed ? ` · ${device.removed_by}` : ""}`}</p>
      {!removed && !device.signed_in && device.signed_out_by && (
        <p className="mt-1 text-xs font-semibold text-red-700" data-device-signed-out="">{`Signed out by ${device.signed_out_by} at ${when(device.signed_out_at)}`}</p>
      )}
      {!removed && device.signed_in && !device.this_device && (
        <div className="mt-2">
          <SignOutButton label="Sign out now" onClick={onSignOut} data-signout-device={device.id} />
        </div>
      )}
    </li>
  );
}

function HistoryLine({ event }: { event: ActivityEvent }) {
  const words = eventWords(event.kind);
  const town = placeText(event.place);
  return (
    <li className={cn("grid gap-x-3 gap-y-0.5 rounded-md border px-3 py-2 text-xs sm:grid-cols-[8.5rem_minmax(0,1fr)_minmax(0,1.3fr)]",
      words.refused ? "border-red-200 bg-red-50 text-red-800" : "border-border bg-white text-charcoal")}
      data-place-event={event.kind} data-place-refused={words.refused ? "" : undefined}>
      <span className="font-semibold tabular-nums">{when(event.at)}</span>
      <span className="min-w-0">
        <span className="font-semibold">{words.label}</span>
        {event.detail && <span className={words.refused ? "" : "text-slate"}>{` · ${event.detail}`}</span>}
        <span className="block truncate text-slate">{[event.device, event.email].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="min-w-0">
        {town ? <span className="font-semibold">{town}</span>
          : <span className="text-slate">{event.place ? event.place.network || "Town not known" : event.ip ? "Town not looked up yet" : "—"}</span>}
        {event.ip && <span className="block truncate text-slate">{event.ip}</span>}
      </span>
    </li>
  );
}

/** My profile and Settings › Security: where and on which device every admin login uses the admin portal. */
export function AdminDevicePlaces() {
  const [activity, setActivity] = useState<AdminActivity | null>(null);
  const [problem, setProblem] = useState("");
  const [loading, setLoading] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [signOut, setSignOut] = useState<SignOutTarget | null>(null);
  const lookedUp = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const found = await listAdminActivity();
      setActivity(found);
      setProblem("");
      // Towns still missing: the website's server looks them up once, then the list loads again.
      if (found.places_missing > 0 && !lookedUp.current && !STATIC_DATA_MODE) {
        lookedUp.current = true;
        void lookUpPlacesNow().then((count) => { if (count > 0) void load(); }).catch(() => undefined);
      }
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not load where the admin portal is used");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const share = async () => {
    setSharing(true);
    try {
      const done = await shareThisDeviceLocation();
      toast.success("This device's place is shared with head office", { description: [done.label, accuracyText(done.accuracy)].filter(Boolean).join(" · ") || undefined });
      void load();
    } catch (cause) {
      toast.error("Could not share this device's place", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setSharing(false);
    }
  };

  const refused = activity?.events.filter((e) => eventWords(e.kind).refused).length ?? 0;
  return (
    <Panel title="Where the admin portal is used">
      <div className="grid gap-4" data-admin-places="">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl text-xs leading-relaxed text-slate">
            Every admin login with the devices it is used on, like seats in a team. The town comes from the internet address and is
            approximate: mobile data often shows another city, and office internet can show the provider&apos;s city. The exact place
            is shown only for a device whose user pressed Share on it (the browser asks first).
          </p>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={loading ? "mr-1 h-3.5 w-3.5 animate-spin" : "mr-1 h-3.5 w-3.5"} /> Refresh
          </Button>
        </div>
        {problem && (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {`Could not load this: ${problem}. If this is new, run the SQL file 20261215210000_admin_device_places.sql in Supabase first.`}
          </p>
        )}
        {activity && activity.logins.map((login) => {
          const devices = activity.devices.filter((d) => d.user_id === login.user_id)
            .sort((a, b) => Number(Boolean(a.removed_at)) - Number(Boolean(b.removed_at)) || String(b.last_seen).localeCompare(String(a.last_seen)));
          // Open sign-ins other than this one (a login's sign-ins on no device of the list count too).
          const others = Math.max(0, (login.sessions ?? devices.filter((d) => d.signed_in && !d.removed_at).length) - (login.me ? 1 : 0));
          return (
            <section key={login.user_id} className="rounded-xl border border-border bg-muted/20 p-3" data-place-login={login.email}>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-navy">
                  {login.name || login.email}
                  {login.name && <span className="ml-1.5 text-xs font-normal text-slate">{login.email}</span>}
                  {login.me && <span className="ml-1.5"><Chip tone="green">You</Chip></span>}
                </p>
                <span className="flex flex-wrap items-center gap-2">
                  {others > 0 && (
                    <SignOutButton label={login.me ? "Sign out all other devices" : "Sign out all devices"} data-signout-login={login.email}
                      onClick={() => setSignOut({ kind: "login", userId: login.user_id, login: loginLabel(login), me: login.me, open: others })} />
                  )}
                  <span className="rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-xs font-bold text-navy" data-place-seats="">
                    {limitSummary(activity.limit, login.in_use)}
                  </span>
                </span>
              </div>
              {devices.length === 0 ? (
                <p className="text-xs text-slate">This login has not opened the admin portal since devices are counted.</p>
              ) : (
                <ul className="grid gap-2 lg:grid-cols-2">
                  {devices.map((device) => (
                    <DevicePlace key={device.id} device={device} sharing={sharing} onShare={() => void share()}
                      onSignOut={() => setSignOut({ kind: "device", id: device.id, login: loginLabel(login), device: deviceTitle(device), town: placeText(device.place) })} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
        {activity && (
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-navy">
              <History className="h-4 w-4 text-gold" /> Who signed in from where
              <span className="text-xs font-normal text-slate">{`last ${activity.events.length}${refused ? ` · ${refused} refused` : ""}`}</span>
            </p>
            {activity.events.length === 0 ? (
              <p className="mt-2 text-xs text-slate">Nothing yet: sign-ins are noted from now on.</p>
            ) : (
              <ul className="mt-2 grid gap-1.5" data-place-history="">
                {activity.events.map((event) => <HistoryLine key={String(event.id)} event={event} />)}
              </ul>
            )}
          </div>
        )}
      </div>
      <SignOutConfirm target={signOut} onClose={() => setSignOut(null)} onDone={() => void load()} />
    </Panel>
  );
}

/** Once per admin device: may head office see this device's exact place? (The browser asks its own question after.) */
export function AdminLocationAsk() {
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setShown(canAskLocation() && locationAnswer() === null); }, []);
  if (!shown) return null;
  const later = () => { setLocationAnswer("declined"); setShown(false); };
  const share = async () => {
    setBusy(true);
    try {
      const done = await shareThisDeviceLocation();
      toast.success("This device's place is shared with head office", { description: [done.label, accuracyText(done.accuracy)].filter(Boolean).join(" · ") || undefined });
      setShown(false);
    } catch (cause) {
      setLocationAnswer("declined");
      setShown(false);
      toast.error("This device's place was not shared", { description: `${cause instanceof Error ? cause.message : ""} Head office sees only the town of the internet address. You can share later from My profile.`.trim() });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="region" aria-label="Share this device's place" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-gold/40 bg-ivory/80 px-4 py-3 text-sm" data-location-ask="">
      <MapPin className="h-5 w-5 shrink-0 text-gold" />
      <p className="min-w-0 flex-1 text-charcoal">
        <span className="font-semibold text-navy">Share this device&apos;s place with head office?</span>{" "}
        Head office can see where the admin portal is used. Without this, it sees only the town of the internet address, which can be wrong.
      </p>
      <div className="flex gap-2">
        <Button size="sm" className="bg-navy text-white hover:bg-navy/90" disabled={busy} onClick={() => void share()} data-location-share="">
          <Crosshair className="mr-1 h-3.5 w-3.5" /> {busy ? "Finding…" : "Share place"}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={later} data-location-later=""><X className="mr-1 h-3.5 w-3.5" /> Not now</Button>
      </div>
    </div>
  );
}
