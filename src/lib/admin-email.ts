import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { readLoginEmailState, type LoginEmailState } from "@/lib/admin-credentials";

/*
 * The admin's login email change (client, 15 Dec 2026: "after changing ... only set new email ... saved then got updated
 * popup ... new password and old email only getting access, need more accurately"). Supabase's "Secure email change"
 * stays on (it covers customers too): the change waited for the links sent to both addresses, and only the new one had
 * been opened. Now (migration 20261215230000_admin_signout_email.sql):
 *   1. the current password is checked by the database (5 wrong tries = 15 minutes locked), then Supabase sends its
 *      link to the new address;
 *   2. once that link is opened, the website's server sets the new email with its key (admin-email.functions.ts) and
 *      the waiting change is cleared; the link sent to the old address is not needed;
 *   3. a waiting change shows on My profile with Finish and Cancel.
 * The static demo keeps a pretend change in this browser.
 */

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const rpc: Rpc = (name, args) => (supabase.rpc as unknown as Rpc).call(supabase, name, args ?? {});

const DEMO_STORE = "gb-demo-email-change";
type DemoChange = { pending_email: string; pending_since: string; new_confirmed: boolean };
function readDemo(): DemoChange | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(DEMO_STORE) ?? "null") as DemoChange | null;
    return value && typeof value.pending_email === "string" ? value : null;
  } catch {
    return null;
  }
}
const writeDemo = (value: DemoChange | null) => {
  try {
    if (value) window.localStorage.setItem(DEMO_STORE, JSON.stringify(value));
    else window.localStorage.removeItem(DEMO_STORE);
  } catch { /* this visit */ }
};

/** The login email now and any change waiting. Null when it could not be read (the SQL not run yet, say). */
export async function loginEmailState(email: string): Promise<LoginEmailState | null> {
  if (STATIC_DATA_MODE) {
    const change = readDemo();
    return {
      email, pending_email: change?.pending_email ?? null, pending_since: change?.pending_since ?? null,
      new_confirmed: change?.new_confirmed ?? false, password_fresh: false, locked_until: null,
    };
  }
  const { data, error } = await rpc("admin_login_email_state");
  if (error) return null;
  return readLoginEmailState(data);
}

/** Step 1: the current password (checked by the database), then Supabase sends its link to the new address. */
export async function startLoginEmailChange(password: string, newEmail: string): Promise<string> {
  const next = newEmail.trim().toLowerCase();
  if (STATIC_DATA_MODE) {
    writeDemo({ pending_email: next, pending_since: new Date().toISOString(), new_confirmed: false });
    return next;
  }
  const { data, error } = await rpc("admin_login_email_check", { _password: password, _new_email: next });
  if (error) throw new Error(/function .* does not exist|schema cache/i.test(error.message)
    ? "Run the SQL file 20261215230000_admin_signout_email.sql in Supabase first" : error.message);
  const checked = (data ?? {}) as { ok?: boolean; problem?: string };
  if (!checked.ok) throw new Error(checked.problem ?? "The login email could not be changed");
  const { error: sendError } = await supabase.auth.updateUser({ email: next }, { emailRedirectTo: `${window.location.origin}/admin/profile` });
  if (sendError) {
    if (/security purposes|rate|seconds/i.test(sendError.message)) throw new Error("A link was sent a moment ago. Wait a minute, then try again.");
    if (/already|registered|exists/i.test(sendError.message)) throw new Error("That email is already used by another login");
    throw new Error(sendError.message);
  }
  return next;
}

/** Step 2: the new address's link was opened; the website's server sets the new email. */
export async function finishLoginEmailChange(password?: string): Promise<{ ok: true; email: string } | { ok: false; problem: string; needsPassword: boolean }> {
  if (STATIC_DATA_MODE) {
    const change = readDemo();
    if (!change) return { ok: false, problem: "No login email change is waiting", needsPassword: false };
    if (!change.new_confirmed) return { ok: false, problem: `Open the link sent to ${change.pending_email} first`, needsPassword: false };
    if (!password) return { ok: false, problem: "Enter your current password to finish", needsPassword: true };
    writeDemo(null);
    return { ok: true, email: change.pending_email };
  }
  const { finishLoginEmailChange: finishOnServer } = await import("@/lib/admin-email.functions");
  const result = await finishOnServer({ data: { password: password || undefined } });
  if (!result.ok) return result;
  // The new email in this browser's sign-in too (names, the account menu).
  await supabase.auth.refreshSession().catch(() => undefined);
  return { ok: true, email: result.email };
}

/** Cancel a waiting change: the login email stays, and both links stop working. */
export async function cancelLoginEmailChange(): Promise<void> {
  if (STATIC_DATA_MODE) { writeDemo(null); return; }
  const { error } = await rpc("admin_login_email_cancel");
  if (error) throw new Error(error.message);
}

/** Demo only: as if the link sent to the new address was opened. */
export function demoOpenEmailLink() {
  const change = readDemo();
  if (change) writeDemo({ ...change, new_confirmed: true });
}
