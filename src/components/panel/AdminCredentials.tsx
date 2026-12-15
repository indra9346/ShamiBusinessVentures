import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { CheckCircle2, KeyRound, Mail, MailWarning } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Panel } from "@/components/panel/widgets";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import {
  emailChangeProblem, emailLinkProblem, isEmailLinkReturn, passwordChangeProblem, waitingEmailWords, type LoginEmailState,
} from "@/lib/admin-credentials";
import { cancelLoginEmailChange, demoOpenEmailLink, finishLoginEmailChange, loginEmailState, startLoginEmailChange } from "@/lib/admin-email";
import { useApp } from "@/lib/store";
import {
  afterSignInAgain, checkInAdminDevice, keepNoteForReload, leaveRefusedDevice, takeNoteAfterReload,
  type AfterSignInAgain, type KeptNote,
} from "@/lib/admin-devices";

/*
 * The administrator's own login (client, 19 Nov 2026: "update the admin credentials, and if he forgot or wants to change
 * his admin password he should be able to"): change the password here with the current one (other browsers are signed
 * out after it), or change the login email. A forgotten password is reset from the admin login page by email. Nobody
 * else ever sees or types the password.
 *
 * Login email (15 Dec 2026: "only set new email ... saved then got updated popup ... new password and old email only
 * getting access"): Supabase keeps "Secure email change" on, so the change used to wait for links at both addresses
 * without saying so. Now the waiting change is shown here; it finishes by itself once the link sent to the NEW address
 * is opened (or with the current password, after 30 minutes), and it can be cancelled. See src/lib/admin-email.ts.
 */
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

export function AdminCredentials({ email }: { email: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [finishPassword, setFinishPassword] = useState("");
  const [busy, setBusy] = useState<"" | "password" | "email" | "finish" | "cancel">("");
  const [problem, setProblem] = useState<{ password: string; email: string; finish: string }>({ password: "", email: "", finish: "" });
  const [state, setState] = useState<LoginEmailState | null>(null);
  const autoFinished = useRef(false);
  const { user, logout } = useApp();
  const navigate = useNavigate();
  const waiting = state?.pending_email ? state : null;

  // The message of a change finished just before the page loaded again (see `finish`).
  useEffect(() => {
    const note = takeNoteAfterReload();
    if (note) toast.success(note.title, { description: note.description, duration: 15000 });
  }, []);

  const loadState = useCallback(async () => {
    const found = await loginEmailState(email);
    if (found) setState(found);
    return found;
  }, [email]);

  /** The link sent to the new address was opened: the website's server makes it the login email. */
  const finishEmail = useCallback(async (password?: string) => {
    setBusy("finish"); setProblem((p) => ({ ...p, finish: "" }));
    try {
      const done = await finishLoginEmailChange(password);
      if (!done.ok) {
        setProblem((p) => ({ ...p, finish: done.problem }));
        void loadState();
        return;
      }
      setFinishPassword("");
      const note = { title: "Login email changed", description: `Sign in with ${done.email} from now on. ${email} no longer signs in.` };
      if (STATIC_DATA_MODE) {
        toast.success(note.title, { description: `Preview: nothing is saved. ${note.description}`, duration: 15000 });
        void loadState();
        return;
      }
      keepNoteForReload(note);
      window.location.reload();
    } catch (cause) {
      setProblem((p) => ({ ...p, finish: cause instanceof Error ? cause.message : "Could not finish the change" }));
    } finally {
      setBusy("");
    }
  }, [email, loadState]);

  // Back from an email link ("#message=..." or "#error=..."): show only a problem, and tidy the address bar.
  useEffect(() => {
    const hash = window.location.hash;
    if (!isEmailLinkReturn(hash)) return;
    const said = emailLinkProblem(hash);
    if (said) setProblem((p) => ({ ...p, email: said }));
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);

  // The waiting change: read now, then every 15 seconds while its link has not been opened (it may be opened on a phone).
  useEffect(() => {
    void loadState();
  }, [loadState]);
  const waitingForLink = Boolean(waiting && !waiting.new_confirmed);
  useEffect(() => {
    if (!waitingForLink) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void loadState(); }, 15_000);
    const onVisible = () => { if (document.visibilityState === "visible") void loadState(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [waitingForLink, loadState]);
  // Link opened and the password was right a moment ago: finish by itself, once.
  useEffect(() => {
    if (waiting?.new_confirmed && waiting.password_fresh && !autoFinished.current) {
      autoFinished.current = true;
      void finishEmail();
    }
  }, [waiting, finishEmail]);

  /**
   * The current password, checked by signing in again as the same person. That is a new sign-in, and with a device
   * limit (Settings > Security) it has no admin rights until this device checks it in, so that is done straight away.
   * "refused": this device is not on the list any more; it has been sent to the admin login.
   */
  const checkCurrent = async (password: string): Promise<AfterSignInAgain> => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error("The current password is not right");
    const check = await checkInAdminDevice();
    const after = afterSignInAgain(check);
    if (after === "refused" && check && !check.ok) {
      await leaveRefusedDevice(check, email, user?.id);
      logout();
      navigate({ to: "/admin/login", replace: true });
    }
    return after;
  };

  /** The change is done. "reload": the page loads again once (it may have loaded without admin rights) and says so after. */
  const finish = (after: AfterSignInAgain, note: KeptNote) => {
    if (after === "reload") {
      keepNoteForReload(note);
      window.location.reload();
      return;
    }
    toast.success(note.title, { description: note.description, duration: 15000 });
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    const why = passwordChangeProblem({ current, next, again, email });
    if (why) { setProblem((p) => ({ ...p, password: why })); return; }
    setBusy("password"); setProblem((p) => ({ ...p, password: "" }));
    try {
      if (STATIC_DATA_MODE) { toast.success("Preview: nothing is saved"); return; }
      const after = await checkCurrent(current);
      if (after === "refused") return;
      const { error } = await supabase.auth.updateUser({ password: next });
      if (error) throw new Error(error.message);
      // Anyone still signed in elsewhere with the old password is signed out (at once: see admin_device_blocked).
      await supabase.auth.signOut({ scope: "others" }).catch(() => undefined);
      setCurrent(""); setNext(""); setAgain("");
      finish(after, {
        title: "Password changed",
        description: waiting
          ? `Sign in with ${email} and the new password. The change of login email to ${waiting.pending_email} has not finished yet.`
          : `Sign in with ${email} and the new password from now on. Other browsers signed in to this account were signed out.`,
      });
    } catch (cause) {
      setProblem((p) => ({ ...p, password: cause instanceof Error ? cause.message : "Could not change the password" }));
    } finally {
      setBusy("");
    }
  };

  const changeEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    const why = emailChangeProblem({ current: email, next: newEmail, password: emailPassword });
    if (why) { setProblem((p) => ({ ...p, email: why })); return; }
    setBusy("email"); setProblem((p) => ({ ...p, email: "", finish: "" }));
    try {
      const sentTo = await startLoginEmailChange(emailPassword, newEmail);
      setEmailPassword(""); setNewEmail("");
      autoFinished.current = false;
      toast.success(`Link sent to ${sentTo}`, {
        description: STATIC_DATA_MODE ? "Preview: no email is sent." : `Open it to finish. Until then, sign in with ${email}.`,
        duration: 15000,
      });
      void loadState();
    } catch (cause) {
      setProblem((p) => ({ ...p, email: cause instanceof Error ? cause.message : "Could not change the login email" }));
    } finally {
      setBusy("");
    }
  };

  const cancelEmail = async () => {
    if (!waiting) return;
    if (!window.confirm(`Cancel the change to ${waiting.pending_email}? The login email stays ${email}, and the links sent for it stop working.`)) return;
    setBusy("cancel");
    try {
      await cancelLoginEmailChange();
      setProblem((p) => ({ ...p, finish: "" }));
      toast.success("Email change cancelled", { description: `The login email stays ${email}.` });
      void loadState();
    } catch (cause) {
      toast.error("Could not cancel the change", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy("");
    }
  };

  const words = waiting ? waitingEmailWords(waiting) : null;
  return (
    <Panel title="Login and password">
      <div className="grid gap-6 md:grid-cols-2">
        <form onSubmit={(e) => void changePassword(e)} className="grid content-start gap-2 text-sm" autoComplete="on">
          <p className="flex items-center gap-2 font-semibold text-navy"><KeyRound className="h-4 w-4 text-gold" />Change password</p>
          <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
          <label className="grid gap-1 text-xs font-semibold text-slate">Current password
            <PasswordInput autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate">New password (at least 8, with a letter and a number)
            <PasswordInput autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-slate">New password again
            <PasswordInput autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          </label>
          {problem.password && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700">{problem.password}</p>}
          <Button type="submit" disabled={busy !== ""} className="justify-self-start bg-navy text-white hover:bg-navy/90">{busy === "password" ? "Changing…" : "Change password"}</Button>
        </form>
        <div className="grid content-start gap-2 text-sm" data-email-change="">
          <p className="flex items-center gap-2 font-semibold text-navy"><Mail className="h-4 w-4 text-gold" />Change login email</p>
          <p className="text-xs text-slate" data-email-now="">{`Now: ${email}`}</p>
          {waiting && words && (
            <div className={waiting.new_confirmed ? "grid gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3" : "grid gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3"}
              data-email-waiting={waiting.new_confirmed ? "confirmed" : "link"}>
              <p className={waiting.new_confirmed ? "flex items-start gap-2 font-semibold text-emerald-900" : "flex items-start gap-2 font-semibold text-amber-950"}>
                {waiting.new_confirmed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <MailWarning className="mt-0.5 h-4 w-4 shrink-0" />}
                <span className="min-w-0 break-words">{words.title}</span>
              </p>
              <p className="break-words text-xs leading-relaxed text-charcoal">{words.body}</p>
              {waiting.pending_since && <p className="text-xs text-slate">{`Asked ${when(waiting.pending_since)}`}</p>}
              {waiting.new_confirmed ? (
                <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void finishEmail(finishPassword); }}>
                  <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-slate">Current password
                    <PasswordInput autoComplete="current-password" value={finishPassword} onChange={(e) => setFinishPassword(e.target.value)} data-email-finish-password="" />
                  </label>
                  <Button type="submit" disabled={busy !== "" || !finishPassword} className="bg-navy text-white hover:bg-navy/90" data-email-finish="">
                    {busy === "finish" ? "Finishing…" : "Finish"}
                  </Button>
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal py-1.5 text-left" disabled={busy !== ""}
                    onClick={() => void loadState()} data-email-check="">I opened it: check now</Button>
                  {STATIC_DATA_MODE && (
                    <Button type="button" size="sm" variant="ghost" className="h-auto min-h-8 whitespace-normal py-1.5 text-left" data-email-demo-open=""
                      onClick={() => { demoOpenEmailLink(); void loadState(); }}>Preview: as if the link was opened</Button>
                  )}
                </div>
              )}
              {problem.finish && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700" data-email-finish-problem="">{problem.finish}</p>}
              <Button type="button" size="sm" variant="ghost" className="justify-self-start text-danger" disabled={busy !== ""} onClick={() => void cancelEmail()} data-email-cancel="">
                {busy === "cancel" ? "Cancelling…" : "Cancel this change"}
              </Button>
            </div>
          )}
          <form onSubmit={(e) => void changeEmail(e)} className="grid content-start gap-2" data-email-start="">
            {waiting && <p className="text-xs font-semibold text-slate">Or change to another address instead</p>}
            <label className="grid gap-1 text-xs font-semibold text-slate">New login email
              <Input type="email" autoComplete="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} data-email-new="" />
            </label>
            <label className="grid gap-1 text-xs font-semibold text-slate">Current password
              <PasswordInput autoComplete="current-password" value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} data-email-password="" />
            </label>
            {problem.email && <p className="rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700" data-email-problem="">{problem.email}</p>}
            <Button type="submit" disabled={busy !== ""} variant="outline" className="h-auto min-h-9 justify-self-start whitespace-normal py-1.5 text-left" data-email-send="">
              {busy === "email" ? "Sending…" : "Send link to the new address"}
            </Button>
            <p className="text-xs leading-relaxed text-slate">
              A link goes to the new address. The old address gets an email too: its link is not needed. The login email
              changes as soon as the new address&apos;s link is opened; until then, sign in with the old one.
            </p>
          </form>
        </div>
      </div>
      <p className="mt-4 text-xs text-slate">Forgot the password? On the admin login page press "Forgot password? Reset it by email": a link to set a new one goes to the login email.</p>
    </Panel>
  );
}
