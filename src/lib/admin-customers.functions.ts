import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { checkNewCustomer } from "@/lib/admin-new-order";

/*
 * A new customer added by head office in the New order window (client, 17 Dec 2026: someone paid and asked head office
 * to make the order, and they may not have an account yet). Only an admin: public.admin_customers_with_mobile refuses
 * anyone else, and it is asked first, so a number that already belongs to a customer is never given a second account;
 * that customer is offered instead. The account is made with this server's service key, its mobile already confirmed
 * (as Supabase writes it, 91 and the 10 digits), so the customer can later sign in with an OTP on that number and see
 * the order. Supabase's own trigger (handle_new_user) makes the profile and the customer role. Nothing is sent to the
 * customer.
 */
type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
type Found = { id: string; full_name: string | null; email: string | null; phone: string | null; guest: boolean };
export type NewCustomer = { id: string; name: string; phone: string; email: string; gst: string };
export type NewCustomerResult =
  | { ok: true; customer: NewCustomer }
  | { ok: false; problem: string; existing?: NewCustomer[] };

export const createCustomerForOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({
    name: z.string().max(200),
    mobile: z.string().max(40),
    email: z.string().max(200).optional(),
    gstin: z.string().max(40).optional(),
  }))
  .handler(async ({ data, context }): Promise<NewCustomerResult> => {
    const checked = checkNewCustomer(data);
    if (!checked.ok) return { ok: false, problem: checked.problem };
    const rpc: Rpc = (name, args) => (context.supabase.rpc as unknown as Rpc).call(context.supabase, name, args ?? {});

    const { data: rows, error } = await rpc("admin_customers_with_mobile", { _mobile: checked.mobile });
    if (error) throw new Error(error.message);
    const people = ((rows ?? []) as Found[]).filter((row) => !row.guest);
    if (people.length) {
      const existing = people.map((row) => ({ id: row.id, name: row.full_name || "Customer", phone: row.phone || checked.mobile, email: row.email || "", gst: "" }));
      return {
        ok: false,
        problem: `This mobile number already belongs to ${existing.map((p) => p.name).join(", ")}. Choose them from the list instead.`,
        existing,
      };
    }

    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) return { ok: false, problem: "The website's server is missing its Supabase service settings, so it cannot add a customer." };
    const server = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: made, error: makeError } = await server.auth.admin.createUser({
      phone: `91${checked.mobile}`,
      phone_confirm: true,
      ...(checked.email ? { email: checked.email } : {}),
      user_metadata: { full_name: checked.name, phone: checked.mobile, ...(checked.gstin ? { gstin: checked.gstin } : {}) },
    });
    if (makeError || !made.user) {
      const message = makeError?.message ?? "no account was returned";
      if (/phone/i.test(message) && /already|registered|exists/i.test(message)) {
        return { ok: false, problem: "This mobile number already has a login that is not a customer's (a partner or staff member). Use another number, or ask the office." };
      }
      if (/email/i.test(message) && /already|registered|exists/i.test(message)) {
        return { ok: false, problem: "This email already has a login. Leave the email empty, or choose that customer from the list." };
      }
      return { ok: false, problem: `Supabase did not add the customer: ${message}` };
    }
    return { ok: true, customer: { id: made.user.id, name: checked.name, phone: checked.mobile, email: checked.email, gst: checked.gstin } };
  });
