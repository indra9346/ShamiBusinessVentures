import { createServerFn } from "@tanstack/react-start";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { SITE_URL } from "@/lib/seo";
import { categoryIsMissing } from "@/lib/category-slug";
import type { StorefrontSnapshot } from "@/lib/storefront-snapshot";
import { keepWarmSockets, type KeepWarmSocket } from "@/lib/keep-warm";

/*
 * The server's copy of the public storefront data (see storefront-snapshot.ts). It is read with the
 * public key, so it holds only what any visitor's browser could read itself. Kept in memory: a page
 * is answered from the copy at once and the copy is refreshed in the background, so no page waits
 * for the database once the server is running.
 */

/** Pages are answered from a copy this young without reading again. */
const FRESH_MS = 15_000;
/** An older copy is still answered (and refreshed behind it) up to this age. */
const STALE_LIMIT_MS = 15 * 60_000;
/** With no copy yet (just after a restart), a page waits at most this long for one. */
const FIRST_READ_WAIT_MS = 2_500;
/**
 * Hostinger stops a Node app that has had no requests for a few minutes and starts it again on the
 * next visit, which then takes ~15 s. A request to the site every few minutes keeps it running.
 */
const KEEP_WARM_EVERY_MS = 4 * 60_000;

type Data = Omit<StorefrontSnapshot, "servedAt">;
type Row = StorefrontSnapshot["branches"][number];

// The build can include this file twice on the server (the server-function chunk and the server
// entry), so the copy lives on globalThis: one copy, one refresh and one keep-warm timer per process.
type State = { current: Data | null; reading: Promise<Data> | null; started: boolean };
const state: State = ((globalThis as { __grainBazarStorefront?: State }).__grainBazarStorefront ??= {
  current: null,
  reading: null,
  started: false,
});

function supabaseConfig() {
  const url = import.meta.env["VITE_SUPABASE_URL"] || process.env["SUPABASE_URL"] || "";
  const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || process.env["SUPABASE_PUBLISHABLE_KEY"] || "";
  return { url: url.replace(/\/+$/, ""), key };
}

async function rest<T>(path: string, init?: { method: "POST"; body: string }): Promise<T> {
  const { url, key } = supabaseConfig();
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are not set");
  const headers: Record<string, string> = { apikey: key, Accept: "application/json" };
  // New publishable keys are not JWTs; legacy anon keys also go in Authorization.
  if (!key.startsWith("sb_")) headers["Authorization"] = `Bearer ${key}`;
  if (init) headers["Content-Type"] = "application/json";
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`${path.split("?")[0]} answered ${response.status}`);
  return (await response.json()) as T;
}

/** The same reads the storefront makes in the browser for a signed-out visitor. */
async function readStorefront(): Promise<Data> {
  const [products, categories, branches, branchStock, branchPrices, settingRows, adBanners] = await Promise.all([
    rest<{ payload: StorefrontSnapshot["products"][number] }[]>("catalog_products?select=payload"),
    rest<{ payload: StorefrontSnapshot["categories"][number] }[]>("store_categories?select=payload&order=sort_order.asc"),
    rest<Row[]>("branches?select=*&order=sort_order.asc,name.asc"),
    // Pre-order batches (14 Nov 2026): arriving units and their dates too; before that migration, the stock alone.
    rest<StorefrontSnapshot["branchStock"]>("branch_stock?select=branch_id,product_id,stock,incoming,incoming_detail")
      .catch(() => rest<StorefrontSnapshot["branchStock"]>("branch_stock?select=branch_id,product_id,stock")),
    rest<StorefrontSnapshot["branchPrices"]>("branch_prices?select=branch_id,product_id,price,listed,pending"),
    rest<{ key: string; value: StorefrontSnapshot["settings"][string] }[]>(
      "settings?select=key,value&is_public=eq.true&key=in.(platform_features,storefront_display,storefront_promotions,festive_theme,site_details,preorder)",
    ),
    rest<StorefrontSnapshot["adBanners"]>("ad_banners?select=*&order=sort_order.asc,created_at.asc"),
  ]);
  // Optional: without it, product pages simply carry no rating.
  // With has_text (15 Dec 2026) the shop tells ratings from written reviews; before that migration, the stars alone.
  const publishedRatings = await rest<NonNullable<StorefrontSnapshot["publishedRatings"]>>(
    "product_reviews?select=product_id,rating,has_text&status=eq.Published",
  ).catch(() => rest<NonNullable<StorefrontSnapshot["publishedRatings"]>>("product_reviews?select=product_id,rating&status=eq.Published"))
    .catch(() => []);
  const settings = Object.fromEntries(settingRows.map((row) => [row.key, row.value]));
  const features = settings["platform_features"];
  const marketplace = !!features && typeof features === "object" && !Array.isArray(features) && features["marketplace_vendors"] === true;
  const vendorPoints = marketplace
    ? await rest<StorefrontSnapshot["vendorPoints"]>("rpc/vendor_fulfilment_points", { method: "POST", body: "{}" }).catch(() => [])
    : [];
  return {
    fetchedAt: Date.now(),
    products: products.map((row) => row.payload),
    categories: categories.map((row) => row.payload),
    branches,
    branchStock,
    branchPrices,
    vendorPoints,
    settings,
    adBanners,
    publishedRatings,
  };
}

function refresh(): Promise<Data> {
  state.reading ??= readStorefront()
    .then((data) => { state.current = data; return data; })
    .finally(() => { state.reading = null; });
  return state.reading;
}

const logFailure = (cause: unknown) =>
  console.warn("Storefront data could not be read:", cause instanceof Error ? cause.message : cause);

/** Waits for a read at most FIRST_READ_WAIT_MS; null if it fails or takes longer. */
const withinWait = (read: Promise<Data>) =>
  Promise.race([
    read,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), FIRST_READ_WAIT_MS)),
  ]).catch((cause: unknown) => { logFailure(cause); return null; });

/** Reads the storefront data at server start and keeps the app awake (production only). */
export function startStorefrontBackgroundWork() {
  if (state.started || STATIC_DATA_MODE) return;
  state.started = true;
  void refresh().catch(logFailure);
  if (!import.meta.env.PROD) return;
  // 2 Dec 2026: the server cannot reach its own public address since Hostinger's CDN was switched off (10 Nov), so the
  // keep-awake call goes to the LiteSpeed sockets of the site's own addresses (see keep-warm.ts).
  const nodeProcess = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  let fs: { existsSync(path: string): boolean } | undefined;
  let http: typeof import("node:http") | undefined;
  try {
    fs = nodeProcess?.getBuiltinModule?.("node:fs") as typeof fs;
    http = nodeProcess?.getBuiltinModule?.("node:http") as typeof http;
  } catch {
    fs = undefined;
    http = undefined;
  }
  const sockets = fs && http ? keepWarmSockets(process.env, (path) => { try { return fs!.existsSync(path); } catch { return false; } }) : [];
  const keepWarm = (process.env["KEEP_WARM_URL"] ?? SITE_URL).replace(/\/+$/, "");
  if (!keepWarm || keepWarm === "off") return;
  console.log(JSON.stringify({ source: "keep-warm", event: "start", via: sockets.length ? "socket" : "url", targets: sockets.length ? sockets.map((s) => s.host) : [keepWarm] }));
  const failed = new Set<string>();
  const pingSocket = (target: KeepWarmSocket) => new Promise<void>((resolve) => {
    const request = http!.request({ socketPath: target.path, path: "/robots.txt", method: "GET", headers: { Host: target.host, "User-Agent": "GrainBazar-keep-warm" }, timeout: 30_000 }, (response) => {
      response.resume();
      response.on("end", () => { failed.delete(target.path); resolve(); });
    });
    request.on("timeout", () => request.destroy(new Error("timed out")));
    request.on("error", (cause) => {
      // Once per socket until it answers again: a stopped twin (www / bare) is normal and starts on its next visit.
      if (!failed.has(target.path)) console.warn(JSON.stringify({ source: "keep-warm", event: "socket_failed", host: target.host, reason: cause.message }));
      failed.add(target.path);
      resolve();
    });
    request.end();
  });
  const timer = setInterval(() => {
    if (sockets.length) {
      for (const target of sockets) void pingSocket(target);
      return;
    }
    void fetch(`${keepWarm}/`, { headers: { "User-Agent": "GrainBazar-keep-warm" }, signal: AbortSignal.timeout(30_000) })
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
  }, KEEP_WARM_EVERY_MS);
  timer.unref?.();
}

async function storefrontSnapshot(): Promise<StorefrontSnapshot | null> {
  startStorefrontBackgroundWork();
  const { current } = state;
  const age = current ? Date.now() - current.fetchedAt : Infinity;
  if (current && age < FRESH_MS) return { ...current, servedAt: Date.now() };
  const next = refresh();
  if (current && age < STALE_LIMIT_MS) {
    next.catch(logFailure);
    return { ...current, servedAt: Date.now() };
  }
  const data = await withinWait(next);
  // No copy in time: the page loads the data in the browser, as before.
  return data ? { ...data, servedAt: Date.now() } : null;
}

export const getStorefrontSnapshot = createServerFn({ method: "GET" }).handler(
  async (): Promise<StorefrontSnapshot | null> => (STATIC_DATA_MODE ? null : storefrontSnapshot()),
);

/**
 * Whether /categories/<slug> gets a "not found" answer. In the copy is enough to say no; saying yes
 * takes a read younger than FRESH_MS, so a category just added still opens. No data in time: no.
 */
export const storeCategoryIsMissing = createServerFn({ method: "GET" })
  .validator((slug: string) => slug)
  .handler(async ({ data: slug }): Promise<boolean> => {
    if (STATIC_DATA_MODE) return false;
    const { current } = state;
    if (current && !categoryIsMissing(slug, current.categories)) return false;
    const fresh = current && Date.now() - current.fetchedAt < FRESH_MS ? current : await withinWait(refresh());
    return categoryIsMissing(slug, fresh?.categories);
  });
