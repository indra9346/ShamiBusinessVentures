// Checks for the administrator's own password and login email changes (19 Nov 2026). No app imports, so the tests load
// it directly.

/** Why a new password can't be used, or "". */
export function passwordChangeProblem(input: { current: string; next: string; again: string; email: string }) {
  if (!input.current) return "Enter your current password";
  if (input.next.length < 8) return "The new password needs at least 8 characters";
  if (!/[A-Za-z]/.test(input.next) || !/\d/.test(input.next)) return "Use at least one letter and one number in the new password";
  if (input.next !== input.again) return "The two new passwords are not the same";
  if (input.next === input.current) return "The new password is the same as the current one";
  const local = input.email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && input.next.toLowerCase().includes(local)) return "Don't use your email name in the password";
  if (/^(password|admin|grainbazar|shami)\d*$/i.test(input.next)) return "That password is too easy to guess";
  return "";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Why the login email can't change to this, or "". */
export function emailChangeProblem(input: { current: string; next: string; password: string }) {
  const next = input.next.trim().toLowerCase();
  if (!EMAIL.test(next)) return "Enter the new email address";
  if (next === input.current.trim().toLowerCase()) return "That is already the login email";
  if (!input.password) return "Enter your current password";
  return "";
}

/* ---------- a login email change in progress (15 Dec 2026) ---------- */

/**
 * The project keeps Supabase's "Secure email change" on, so a change waits for the link sent to the new address. Once
 * it is opened, the website's server finishes the change (the link sent to the old address is not needed).
 */
export type LoginEmailState = {
  email: string;
  pending_email: string | null;
  pending_since: string | null;
  /** The link sent to the new address was opened. */
  new_confirmed: boolean;
  /** The current password was right in the last 30 minutes: the change can finish by itself. */
  password_fresh: boolean;
  /** Too many wrong passwords: no more tries until then. */
  locked_until: string | null;
};

export function readLoginEmailState(raw: unknown): LoginEmailState | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value["email"] !== "string") return null;
  const text = (key: string) => (typeof value[key] === "string" && value[key] ? (value[key] as string) : null);
  return {
    email: value["email"],
    pending_email: text("pending_email"),
    pending_since: text("pending_since"),
    new_confirmed: value["new_confirmed"] === true,
    password_fresh: value["password_fresh"] === true,
    locked_until: text("locked_until"),
  };
}

/** What the waiting box says. */
export function waitingEmailWords(state: Pick<LoginEmailState, "email" | "pending_email" | "new_confirmed">) {
  const next = state.pending_email ?? "";
  if (!state.new_confirmed) {
    return {
      title: `Waiting for the link sent to ${next}`,
      body: `Open the link in the email sent to ${next} (look in spam too). Until then the login email stays ${state.email}: sign in with it. The link sent to ${state.email} is not needed.`,
    };
  }
  return {
    title: `${next} is confirmed`,
    body: `Enter your current password and press Finish to make ${next} the login email. Until then, sign in with ${state.email}.`,
  };
}

/**
 * After an email link, Supabase comes back to this page with "#message=..." or "#error=...&error_description=...".
 * The error to show, or "" (the message itself is not shown: the waiting box says where things stand).
 */
export function emailLinkProblem(hash: string): string {
  const params = new URLSearchParams(String(hash ?? "").replace(/^#/, ""));
  if (!params.get("error") && !params.get("error_code")) return "";
  const said = (params.get("error_description") ?? "").replace(/\+/g, " ").trim();
  if (/expired|invalid/i.test(said)) return "That email link has expired or was already used. Start the change again below.";
  return said ? `The email link did not work: ${said}` : "The email link did not work. Start the change again below.";
}
export const isEmailLinkReturn = (hash: string) => /(^|[#&])(message|error|error_code)=/.test(String(hash ?? ""));
