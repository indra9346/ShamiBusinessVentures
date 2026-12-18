// Who may use order-sms: only this project's own server, which shows one of the project's server keys.
//
// 18 Dec 2026: every order SMS since 20 Nov 2026 had failed with "Unauthorized". Supabase has two kinds of server key:
// the older service-role key (a long JWT, in SUPABASE_SERVICE_ROLE_KEY) and the newer secret keys ("sb_secret_...", in
// SUPABASE_SECRET_KEYS as {"default":"sb_secret_..."}). The function knew only the older one, so a website holding a
// newer one was refused. Both open the same doors in this project, so both are accepted here; nothing else is.
// No Deno calls, so tests/order-sms-caller.test.ts runs these rules as they are.

/** Every server key of this project, from the function's own settings. A setting that can't be read adds nothing. */
export function serverKeys(serviceRole: string | undefined, secretKeysJson: string | undefined): string[] {
  const keys = [serviceRole ?? ""];
  try {
    const named: unknown = JSON.parse(secretKeysJson || "{}");
    if (named && typeof named === "object") keys.push(...Object.values(named as Record<string, unknown>).filter((v): v is string => typeof v === "string"));
  } catch {
    // Not JSON: only the service-role key counts.
  }
  // A short value can't be a real key; never let an empty or broken setting match an empty or short header.
  return [...new Set(keys.map((key) => key.trim()).filter((key) => key.length >= 20))];
}

/** The keys the caller shows: the bearer token, and the apikey header Supabase uses for the newer keys. */
export function shownKeys(headers: { get(name: string): string | null }): string[] {
  const bearer = (headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const apikey = (headers.get("apikey") ?? "").trim();
  return [...new Set([bearer, apikey].filter(Boolean))];
}

/** Compares the whole of both, so the time taken does not tell how much of a key was right. */
function same(a: string, b: string) {
  let different = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) different |= a.charCodeAt(i) ^ (b.charCodeAt(i % b.length) || 0);
  return different === 0;
}

/** Whether the caller shows one of this project's server keys. */
export function isOwnServer(shown: string[], own: string[]): boolean {
  let found = false;
  for (const key of shown) for (const mine of own) if (same(key, mine)) found = true;
  return found;
}

/** What was shown, for the function's log when a caller is refused: the kind only, never any part of the key. */
export function shownKind(shown: string[]): string {
  if (!shown.length) return "no key";
  return shown.map((key) => (key.startsWith("sb_secret_") ? "a secret key" : key.startsWith("sb_publishable_") ? "the public key" : key.startsWith("eyJ") ? "a JWT" : "something else")).join(" and ");
}
