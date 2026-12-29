import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { DataTable, Panel } from "@/components/panel/widgets";
import { loadAppInstalls, type AppInstalls } from "@/lib/app-install";

/*
 * Admin > Customers > App installs (29 Dec 2026, owner: "Have to know how many customers are installing our app").
 * Each phone or computer counts once; the office's own devices are kept out of the customer numbers.
 */
export function useAppInstalls() {
  const [data, setData] = useState<AppInstalls | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    void loadAppInstalls()
      .then((value) => { if (live) setData(value); })
      .catch((error: unknown) => { if (live) setProblem(error instanceof Error ? error.message : "unknown"); });
    return () => { live = false; };
  }, []);
  return { data, problem };
}

const PLATFORM: Record<string, string> = { android: "Android phone", iphone: "iPhone or iPad", computer: "Computer", other: "Other" };
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");

export function AppInstallsPanel({ installs, problem }: { installs: AppInstalls | null; problem: string }) {
  const figures: [string, number][] = installs ? [
    ["Phones and computers with the app", installs.devices],
    ["Customers signed in", installs.customers],
    ["Not signed in", installs.notSignedIn],
    ["Android", installs.android],
    ["iPhone", installs.iphone],
    ["New in 7 days", installs.new7Days],
    ["Opened in 30 days", installs.opened30Days],
  ] : [];
  return (
    <Panel id="app-installs" title="App installs" className="mt-6">
      {!installs ? <p className="text-sm text-slate">{problem ? "App installs could not be read. Reload to try again." : "Loading…"}</p> : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 xl:grid-cols-7">
            {figures.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-slate">{label}</dt>
                <dd className="text-xl font-bold tabular-nums text-navy">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="my-3 text-xs leading-relaxed text-slate">
            Counting began on 29 Dec 2026. A phone that installed the app before that is counted the next time it opens the app. An iPhone is counted when the app is first opened. Phones do not tell us when the app is removed.
          </p>
          <DataTable
            thinScroll
            pageSize={10}
            empty="No installs counted yet"
            columns={["Customer", "Device", "First counted", "Last opened"]}
            rows={installs.recent.map((r) => [
              r.userId
                ? <span><Link to="/admin/customers/$id" params={{ id: r.userId }} className="font-semibold text-navy hover:text-gold">{r.name || "No name"}</Link>{r.staff && <span className="ml-1.5 text-xs text-slate">Office</span>}</span>
                : <span className="text-slate">Not signed in</span>,
              PLATFORM[r.platform] ?? "Other",
              day(r.firstSeenAt),
              day(r.lastSeenAt),
            ])}
          />
        </>
      )}
    </Panel>
  );
}
