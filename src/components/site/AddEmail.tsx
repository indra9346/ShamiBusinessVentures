import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { OtpVerifyStep } from "@/components/site/OtpForm";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { useEmailOtp } from "@/lib/otp";
import { useApp } from "@/lib/store";

/**
 * My Profile, for a customer who signed up by phone and skipped the email (client, 24 Dec 2026): type it, enter the code
 * sent to it, and it is saved for good. The page shows this only while the account has no email, so afterwards the email is
 * read-only like the rest. Opening the link in the same message works too: this page notices when the customer comes back.
 */
export function AddEmail() {
  const { user, login } = useApp();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const otp = useEmailOtp({ addEmail: true });
  const done = useRef(false);

  const finish = (added: string) => {
    if (!user || done.current) return;
    done.current = true;
    login({ ...user, email: added });
    toast.success("Your email is verified and saved");
  };
  const finishRef = useRef(finish);
  useEffect(() => { finishRef.current = finish; });

  const waiting = otp.stage === "verify";
  useEffect(() => {
    if (!waiting || STATIC_DATA_MODE) return;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
      if (data.user?.email) finishRef.current(data.user.email);
    };
    const onBack = () => void look();
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [waiting]);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="mt-2 flex h-11 items-center gap-2 rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-midnight">
        <Plus className="h-4 w-4" aria-hidden /> Add email
      </button>
    );
  }

  const clean = email.trim().toLowerCase();
  return (
    <div className="mt-3 max-w-md" data-add-email={otp.stage}>
      {waiting ? (
        <>
          <OtpVerifyStep destination={clean} otp={otp} submitLabel="Verify email" onSubmit={async () => { if (await otp.verify()) finish(clean); }} />
          {otp.problem && <p role="alert" className="mt-3 text-xs font-semibold text-danger">{otp.problem}</p>}
          <p className="mt-3 text-xs text-slate">Not in your inbox? Look in Spam or Promotions too.</p>
          <p className="mt-1 text-xs text-slate">If the email has a link and no code, open the link, then come back to this page.</p>
        </>
      ) : (
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!otp.sending) void otp.send(clean, "email"); }}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-charcoal">Your email address</span>
            <Input type="email" required autoFocus autoComplete="email" inputMode="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} className="h-11" />
          </label>
          {otp.problem && <p role="alert" className="text-xs font-semibold text-danger">{otp.problem}</p>}
          <p className="text-xs text-slate">Check it carefully. After you verify it, only our office can change it.</p>
          <div className="flex gap-2">
            <button disabled={otp.sending} className="h-11 flex-1 rounded-md bg-navy text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60">
              {otp.sending ? "Sending…" : "Send code"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="h-11 rounded-md border border-border px-4 text-sm font-semibold text-slate hover:text-navy">Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
