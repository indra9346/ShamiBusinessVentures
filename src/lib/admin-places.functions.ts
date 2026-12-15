import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isPublicIp, placeFromFreeIpApi, placeFromIpapi, type IpPlace } from "@/lib/admin-device-rules";

/*
 * Where the admin portal is used (client, 15 Dec 2026): the town of each internet address seen on an admin device,
 * looked up once by this server and kept in ip_places (the database only takes addresses seen on admin devices that
 * have no town yet, and only from an admin). Only the address is sent, never a name or an email: ipapi.co first (free,
 * about 1,000 a day), then freeipapi.com. The town is approximate: mobile data often shows another city.
 */
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
type Found = IpPlace & { ip: string; source: string };

const HEADERS = { "User-Agent": "GrainBazar/1.0 (+https://grainbazar.com)", Accept: "application/json" };

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
  if (!response.ok) return null;
  return response.json();
}

async function lookUp(ip: string): Promise<Found | null> {
  const address = encodeURIComponent(ip);
  try {
    const place = placeFromIpapi(await fetchJson(`https://ipapi.co/${address}/json/`));
    if (place) return { ...place, ip, source: "ipapi.co" };
  } catch { /* try the next one */ }
  try {
    const place = placeFromFreeIpApi(await fetchJson(`https://freeipapi.com/api/json/${address}`));
    if (place) return { ...place, ip, source: "freeipapi.com" };
  } catch { /* not found this time: asked again next time */ }
  return null;
}

export const lookUpAdminPlaces = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const rpc: Rpc = (name, args) => (context.supabase.rpc as unknown as Rpc).call(context.supabase, name, args ?? {});
    const { data, error } = await rpc("admin_ip_places_todo");
    if (error) throw new Error(error.message);
    const todo = Array.isArray(data) ? data.filter((ip): ip is string => typeof ip === "string" && ip.length <= 60) : [];
    const started = Date.now();
    const rows: Found[] = [];
    for (const ip of todo.slice(0, 20)) {
      if (Date.now() - started > 20_000) break;
      if (!isPublicIp(ip)) {
        rows.push({ ip, city: "", region: "", country: "", lat: null, lng: null, network: "Private network", source: "private" });
        continue;
      }
      const found = await lookUp(ip);
      if (found) rows.push(found);
    }
    if (rows.length === 0) return { lookedUp: 0, left: todo.length };
    const saved = await rpc("admin_ip_places_save", { _rows: rows });
    if (saved.error) throw new Error(saved.error.message);
    return { lookedUp: Number(saved.data) || 0, left: Math.max(0, todo.length - rows.length) };
  });
