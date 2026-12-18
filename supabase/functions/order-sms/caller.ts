// Who may use order-sms: only this project's own server, which shows one of the project's server keys.
//
// 18 Dec 2026: every order SMS since 20 Nov 2026 had failed with "Unauthorized". The website's key is a real server key
// of this project (a JWT with the role service_role), but not the same text as the copy Supabase gives this function in
// SUPABASE_SERVICE_ROLE_KEY, so comparing the text refused it. Now a key is accepted when it is one of the function's own
// (the service-role key, or a secret key in SUPABASE_SECRET_KEYS), or else when Supabase itself accepts it as a server key.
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

/** Whether a key says it is a server key: a JWT whose role is service_role. Anyone can write that, so it proves nothing. */
export function claimsServerRole(key: string): boolean {
  const parts = key.split(".");
  if (parts.length !== 3 || key.length > 2000) return false;
  try {
    const claims: unknown = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Boolean(claims) && (claims as Record<string, unknown>)["role"] === "service_role";
  } catch {
    return false;
  }
}

/** A user that can't exist: looking it up tells whether the key may look users up, and returns nobody's details. */
const NOBODY = "00000000-0000-0000-0000-000000000000";

/**
 * Asks Supabase Auth, which checks the key's signature, to look up a user that doesn't exist. Only a server key gets as
 * far as "user not found"; the public key, a customer's or admin's sign-in, and a made-up key are refused before that.
 * Any other answer, or none, counts as no.
 */
export async function supabaseAcceptsServerKey(url: string | undefined, key: string, ask: typeof fetch = fetch): Promise<boolean> {
  if (!url || !claimsServerRole(key)) return false;
  try {
    const response = await ask(`${url.replace(/\/$/, "")}/auth/v1/admin/users/${NOBODY}`, {
      headers: { apikey: key, authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000),
    });
    const reply = (await response.json().catch(() => null)) as { error_code?: unknown } | null;
    return response.status === 404 && reply?.error_code === "user_not_found";
  } catch {
    return false;
  }
}

/** What was shown, for the function's log when a caller is refused: the kind only, never any part of the key. */
export function shownKind(shown: string[]): string {
  if (!shown.length) return "no key";
  return shown.map((key) => (key.startsWith("sb_secret_") ? "a secret key" : key.startsWith("sb_publishable_") ? "the public key" : key.startsWith("eyJ") ? "a JWT" : "something else")).join(" and ");
}
