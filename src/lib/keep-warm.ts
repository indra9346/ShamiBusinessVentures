/*
 * Keeping the site awake on Hostinger (2 Dec 2026).
 *
 * LiteSpeed starts one Node process per web address (grainbazar.com, www.grainbazar.com, the Hostinger temporary
 * address) and stops it after 5 minutes without a request ("lsnode: no request in 300 seconds, exit."), so the next
 * visitor waits for a cold start. The keep-awake call to the public address stopped reaching the app when Hostinger's
 * CDN was switched off on 10 Nov (the server cannot call its own public address: see scripts/zoho-sync-cron.mjs).
 * Instead the app now calls the LiteSpeed sockets of its own addresses directly; a request there counts as a request,
 * so a running process stays up. (A stopped one still starts on the next real visit.)
 *
 * Pure: the caller passes the environment and a file-exists check, so the node tests load it.
 */

export const DEFAULT_SOCKET_DIR = "/usr/local/lsws/extapp-sock";

export type KeepWarmSocket = { path: string; host: string };

const SOCKET_RE = /extapp-sock\/([^/]+?):_\.sock$/;

/** The web address a LiteSpeed app socket belongs to ("…/www.grainbazar.com:_.sock" → "www.grainbazar.com"). */
export function socketHost(path: string): string | null {
  return SOCKET_RE.exec(path)?.[1] ?? null;
}

/**
 * The sockets to call: any LiteSpeed app socket named in the environment, then the site's own address and its www /
 * bare twin in the socket folder, as long as the socket file exists. Each once, in that order.
 */
export function keepWarmSockets(env: Record<string, string | undefined>, exists: (path: string) => boolean): KeepWarmSocket[] {
  if ((env["KEEP_WARM_URL"] ?? "").trim() === "off") return [];
  const dir = (env["KEEP_WARM_SOCKET_DIR"] || DEFAULT_SOCKET_DIR).replace(/\/+$/, "");
  const candidates: string[] = [];
  for (const value of Object.values(env)) if (value && SOCKET_RE.test(value.trim())) candidates.push(value.trim());
  let siteHost = "";
  try {
    siteHost = new URL((env["KEEP_WARM_URL"] || env["SITE_URL"] || "https://grainbazar.com").trim()).hostname;
  } catch {
    siteHost = "";
  }
  if (siteHost) {
    const bare = siteHost.replace(/^www\./, "");
    for (const host of [siteHost, bare, `www.${bare}`]) candidates.push(`${dir}/${host}:_.sock`);
  }
  const seen = new Set<string>();
  const out: KeepWarmSocket[] = [];
  for (const path of candidates) {
    const host = socketHost(path);
    if (!host || seen.has(path) || !exists(path)) continue;
    seen.add(path);
    out.push({ path, host });
  }
  return out;
}
