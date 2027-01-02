import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { showAuthNotice } from "@/components/site/AuthNotice";
import { supabase } from "@/integrations/supabase/client";
import type { Role } from "@/lib/store";
import { STATIC_DATA_MODE, STATIC_DEMO_OTP } from "@/lib/demo-mode";

const OTP_TTL = 5 * 60;
const RESEND_AFTER = 30;
/** Supabase sends one email a minute to the same account. */
const RESEND_ADD_EMAIL_AFTER = 60;

export type OtpStage = "request" | "verify";
export type OtpChannel = "email" | "phone";
/**
 * `addEmail`: for someone already signed in (by phone) who has no email yet. The code goes to the new address and, once it
 * is right, Supabase puts the email on this same account; no other account is made. The database copies it to the profile.
 */
type OtpOptions = { shouldCreateUser?: boolean; requiredRole?: Role; initialChannel?: OtpChannel; addEmail?: boolean };
type OtpMetadata = Record<string, string>;

/**
 * What the customer typed on Login or Sign up, kept while the page is open so the other tab has it too (someone with no
 * account taps Sign up and their number is already there). Never saved; cleared once they are signed in.
 */
export const typedSignIn: { channel: OtpChannel; email: string; phone: string } = { channel: "email", email: "", phone: "" };
export function clearTypedSignIn() { Object.assign(typedSignIn, { channel: "email", email: "", phone: "" }); }

/** The current Supabase project sends 8-digit email OTPs and 6-digit SMS OTPs. */
export function otpLengthForChannel(channel: OtpChannel) {
  return channel === "email" ? 8 : 6;
}

export function normalisePhone(value: string) {
  return value.replace(/\D/g, "").slice(-10);
}

export function isValidPhone(value: string) {
  return /^[6-9]\d{9}$/.test(normalisePhone(value));
}

export function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

/** Sends and verifies one-time codes through the configured Supabase Auth project. */
export function useEmailOtp({ shouldCreateUser = true, requiredRole, initialChannel = "email", addEmail = false }: OtpOptions = {}) {
  const [stage, setStage] = useState<OtpStage>("request");
  const [channel, setChannel] = useState<OtpChannel>(initialChannel);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [expiresIn, setExpiresIn] = useState(0);
  const [resendIn, setResendIn] = useState(0);
  const destinationRef = useRef("");
  const metadataRef = useRef<OtpMetadata | undefined>(undefined);
  /** What went wrong last, for a form that also says it in its own place (the notice on top goes away by itself). */
  const [problem, setProblem] = useState("");
  const tell = useCallback((title: string, description?: string, tone?: "error" | "warning" | "info") => {
    setProblem(description ? `${title}. ${description}` : title);
    showAuthNotice(title, description, tone);
  }, []);

  useEffect(() => {
    if (stage !== "verify") return;
    const timer = setInterval(() => {
      setExpiresIn((value) => Math.max(0, value - 1));
      setResendIn((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [stage]);

  const send = useCallback(
    async (destination: string, via: OtpChannel = channel, metadata?: OtpMetadata) => {
      setProblem("");
      const cleanEmail = destination.trim().toLowerCase();
      if (via === "email" && !isValidEmail(cleanEmail)) {
        tell("Enter a valid email address");
        return false;
      }
      if (via === "phone" && !isValidPhone(destination)) {
        tell("Enter a valid 10-digit Indian mobile number");
        return false;
      }

      setSending(true);
      const requestMetadata = metadata ?? metadataRef.current;
      if (STATIC_DATA_MODE) {
        destinationRef.current = via === "email" ? cleanEmail : `+91${normalisePhone(destination)}`;
        metadataRef.current = requestMetadata;
        setChannel(via);
        setCode("");
        setStage("verify");
        setExpiresIn(OTP_TTL);
        setResendIn(RESEND_AFTER);
        setSending(false);
        toast.success("Static preview code ready", {
          description: `Use ${STATIC_DEMO_OTP[via]}. No email or SMS was sent.`,
        });
        return true;
      }
      let result;
      try {
        result = via === "email" && addEmail
          ? await supabase.auth.updateUser({ email: cleanEmail }, { emailRedirectTo: `${window.location.origin}/account/profile` })
          : via === "email"
          ? await supabase.auth.signInWithOtp({
              email: cleanEmail,
              options: {
                shouldCreateUser,
                ...(requestMetadata ? { data: requestMetadata } : {}),
              },
            })
          : await supabase.auth.signInWithOtp({
              phone: `+91${normalisePhone(destination)}`,
              options: {
                shouldCreateUser,
                ...(requestMetadata ? { data: requestMetadata } : {}),
              },
            });
      } catch {
        tell("Could not connect to the verification service");
        return false;
      } finally {
        setSending(false);
      }

      if (result.error) {
        const msg = result.error.message || "";
        const errCode = (result.error as { code?: string }).code || "";
        if (addEmail && (errCode === "email_exists" || /already|registered|exists/i.test(msg))) {
          tell("This email is already used by another account", "Use a different email, or chat with us for help.");
          return false;
        }
        if (addEmail && (/session/i.test(errCode) || /session|jwt/i.test(msg))) {
          tell("You are signed out", "Please log in again, then add your email.");
          return false;
        }
        if (errCode === "phone_provider_disabled" || msg.toLowerCase().includes("unsupported phone provider")) {
          tell("Phone sign-in is not available right now", "Please use your email for now.");
          return false;
        }
        if (errCode === "otp_disabled" || msg.toLowerCase().includes("signups not allowed for otp")) {
          tell("No Account Found", "No registered customer account exists with this phone or email. Please register first.");
          return false;
        }
        // SMS paused for this number (our SMS provider's or Supabase's limit): never leave the customer waiting; switch to
        // Email OTP at once so they can carry on (Sandesh, 23 Nov 2026: "this 10 mins barrier, customers leave the site").
        if (via === "phone" && (errCode === "over_sms_send_rate_limit" || /rate limit|too many codes|codes to this number are paused/i.test(msg))) {
          setChannel("email");
          tell("Continue with your email", "SMS codes to this number are paused for a few minutes. Enter your email to get the code now, or try SMS again shortly.", "info");
          return false;
        }
        if (errCode === "over_email_send_rate_limit" || msg.toLowerCase().includes("rate limit")) {
          tell("Too Many Requests", "Please wait a minute before requesting another code.");
          return false;
        }
        tell("Could not send the verification code", result.error.message);
        return false;
      }

      destinationRef.current = via === "email" ? cleanEmail : `+91${normalisePhone(destination)}`;
      metadataRef.current = requestMetadata;
      setChannel(via);
      setCode("");
      setStage("verify");
      setExpiresIn(OTP_TTL);
      setResendIn(addEmail ? RESEND_ADD_EMAIL_AFTER : RESEND_AFTER);
      toast.success(via === "phone" ? "Verification code sent by SMS" : "Verification code sent by email", {
        description: `Check ${via === "phone" ? destinationRef.current : cleanEmail}. The code expires in 5 minutes.`,
      });
      return true;
    },
    [channel, shouldCreateUser, addEmail, tell],
  );

  const verify = useCallback(async () => {
    setProblem("");
    const expectedLength = otpLengthForChannel(channel);
    if (!new RegExp(`^\\d{${expectedLength}}$`).test(code)) {
      tell(`Enter the ${expectedLength}-digit verification code`);
      return false;
    }
    if (expiresIn <= 0 || !destinationRef.current) {
      tell("This code has expired", "Request a new verification code.");
      return false;
    }

    setVerifying(true);
    if (STATIC_DATA_MODE) {
      setVerifying(false);
      if (code !== STATIC_DEMO_OTP[channel]) {
        tell(`For static preview, enter ${STATIC_DEMO_OTP[channel]}`);
        return false;
      }
      return true;
    }
    let result;
    try {
      result = channel === "email"
        ? await supabase.auth.verifyOtp({ email: destinationRef.current, token: code, type: addEmail ? "email_change" : "email" })
        : await supabase.auth.verifyOtp({ phone: destinationRef.current, token: code, type: "sms" });
    } catch {
      tell("Could not connect to the verification service");
      return false;
    } finally {
      setVerifying(false);
    }

    if (result.error || !result.data.user) {
      tell("The verification code could not be confirmed", result.error?.message ?? "Request a new code and try again.");
      return false;
    }

    if (requiredRole) {
      let hasAuthorizedRole = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data: roleRows } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", result.data.user.id);
        const roles = (roleRows ?? []).map((row) => row.role);
        if (requiredRole === "customer" ? roles.length > 0 : roles.includes(requiredRole)) {
          hasAuthorizedRole = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      if (!hasAuthorizedRole) {
        await supabase.auth.signOut({ scope: "local" });
        tell(`This account is not authorized for ${requiredRole} access`);
        return false;
      }
    }

    return true;
  }, [channel, code, expiresIn, requiredRole, addEmail, tell]);

  const reset = useCallback(() => {
    destinationRef.current = "";
    metadataRef.current = undefined;
    setCode("");
    setStage("request");
    setExpiresIn(0);
    setResendIn(0);
  }, []);

  return {
    stage,
    problem,
    channel,
    setChannel,
    code,
    setCode,
    send,
    verify,
    reset,
    sending,
    verifying,
    expiresIn,
    resendIn,
    canResend: resendIn <= 0,
  };
}

export function formatCountdown(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}
