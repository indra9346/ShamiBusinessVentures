import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/*
 * Login email change, last step (client, 15 Dec 2026: the new email was "saved" and an "updated" message came, but
 * only the old email could sign in). This project keeps Supabase's "Secure email change" on (it covers customers too):
 * Supabase waits for the links sent to both addresses. Once the admin opened the link sent to the NEW address, the
 * database says the change may finish (admin_login_email_ready: an admin on an allowed device, the new address proven,
 * the current password right in the last 30 minutes or given again now, 5 wrong tries = 15 minutes locked). This
 * server then sets the new email with its service key, and the database clears the waiting change and both links and
 * writes it to the sign-in history (admin_login_email_done). Nothing is sent anywhere else.
 */
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
type Ready = { ok?: boolean; problem?: string; needs_password?: boolean; email?: string; old?: string };
export type FinishEmailResult = { ok: true; email: string; old: string } | { ok: false; problem: string; needsPassword: boolean };

export const finishLoginEmailChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ password: z.string().max(200).optional() }))
  .handler(async ({ data, context }): Promise<FinishEmailResult> => {
    const rpc: Rpc = (name, args) => (context.supabase.rpc as unknown as Rpc).call(context.supabase, name, args ?? {});
    const { data: answer, error } = await rpc("admin_login_email_ready", { _password: data.password ? data.password : null });
    if (error) throw new Error(error.message);
    const ready = (answer ?? {}) as Ready;
    if (!ready.ok || !ready.email) {
      return { ok: false, problem: ready.problem ?? "The login email could not be changed", needsPassword: Boolean(ready.needs_password) };
    }

    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) {
      return { ok: false, problem: "The website's server is missing its Supabase service settings, so it cannot change the email.", needsPassword: false };
    }
    const server = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: setError } = await server.auth.admin.updateUserById(context.userId, { email: ready.email, email_confirm: true });
    if (setError) {
      const taken = /already|registered|exists/i.test(setError.message);
      return { ok: false, problem: taken ? "That email is already used by another login" : `Supabase did not change the login email: ${setError.message}`, needsPassword: false };
    }
    // The email has changed now. If this last tidy-up fails, the waiting note disappears by itself (it matches the email).
    await rpc("admin_login_email_done").catch(() => undefined);
    return { ok: true, email: ready.email, old: ready.old ?? "" };
  });
