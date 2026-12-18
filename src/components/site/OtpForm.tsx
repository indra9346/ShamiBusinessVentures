import { Mail, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { formatCountdown, normalisePhone, otpLengthForChannel, useEmailOtp, type OtpChannel } from "@/lib/otp";

/**
 * Step 1: choose email or phone and request a code.
 */
export function OtpRequestStep({
  otp,
  email,
  setEmail,
  phone,
  setPhone,
  emailLabel = "Email",
  submitLabel = "Send OTP",
  metadata,
  purpose = "login",
}: {
  otp: ReturnType<typeof useEmailOtp>;
  email: string;
  setEmail: (v: string) => void;
  phone: string;
  setPhone: (v: string) => void;
  emailLabel?: string;
  submitLabel?: string;
  metadata?: Record<string, string>;
  /** What the code is for, said beside the box it is sent to. */
  purpose?: "login" | "verify";
}) {
  // 18 Dec 2026 (client: "remove OTP from button. Keep it Email | Phone. Somewhere mention OTP will be sent to
  // verify/login"): the buttons choose where; the line under the box says what comes.
  const tabs: { key: OtpChannel; label: string; icon: LucideIcon }[] = [
    { key: "email", label: "Email", icon: Mail },
    { key: "phone", label: "Phone", icon: Smartphone },
  ];
  const promise = otp.channel === "phone"
    ? purpose === "login" ? "We will send an OTP by SMS to this number to log you in." : "We will send an OTP by SMS to this number to verify it."
    : purpose === "login" ? "We will send an OTP to this email to log you in." : "We will send an OTP to this email to verify it.";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void otp.send(otp.channel === "phone" ? phone : email.trim(), otp.channel, metadata);
      }}
      className="space-y-4"
    >
      <div className="flex rounded-md border border-border p-1" role="group" aria-label="Email or phone">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => otp.setChannel(t.key)}
            aria-pressed={otp.channel === t.key}
            className={`flex h-9 flex-1 items-center justify-center gap-1.5 rounded text-sm font-semibold transition-colors ${
              otp.channel === t.key ? "bg-navy text-white" : "text-slate hover:text-navy"
            }`}
          >
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          </button>
        ))}
      </div>

      {otp.channel === "email" ? (
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-charcoal">{emailLabel}</span>
          <Input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" />
        </label>
      ) : (
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-charcoal">Mobile number</span>
          <div className="flex items-center gap-2">
            <span className="rounded-md border border-border bg-ivory px-3 py-2 text-sm font-semibold text-navy">
              +91
            </span>
            <Input
              value={phone}
              onChange={(e) => setPhone(normalisePhone(e.target.value))}
              inputMode="numeric"
              autoComplete="tel"
              placeholder="98XXXXXXXX"
            />
          </div>
        </label>
      )}

      <p className="flex items-start gap-1.5 text-xs text-slate" data-otp-promise=""><ShieldCheck className="h-4 w-4 shrink-0 text-gold" aria-hidden /> {promise}</p>
      <button
        disabled={otp.sending}
        className="w-full rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60"
      >
        {otp.sending ? "Sending code…" : submitLabel}
      </button>
    </form>
  );
}

/**
 * Step 2 of the login flows: OTP entry.
 */
export function OtpVerifyStep({
  destination,
  otp,
  submitLabel,
  onSubmit,
}: {
  destination: string;
  otp: ReturnType<typeof useEmailOtp>;
  submitLabel: string;
  onSubmit: () => void;
}) {
  const shown = otp.channel === "phone" ? `+91 ${normalisePhone(destination)}` : destination;
  const otpLength = otpLengthForChannel(otp.channel);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="space-y-4"
    >
      <div className="rounded-md border border-dashed border-gold/50 bg-ivory p-3 text-xs text-slate">
        <p><span>{otpLength === 8 ? "We sent an 8-digit code to" : `We sent a ${otpLength}-digit code to`}</span>{" "}<span className="font-semibold text-navy" data-no-translate>{shown}</span></p>
        {/* 18 Dec 2026 (client: "add a line like: this OTP is from Grain Bazar"): our SMS company's fixed OTP text does not
            carry our name, so the page says it (the text itself can change once our own SMS template is approved). */}
        {otp.channel === "phone" && <p className="mt-1">This OTP is from Grain Bazar. The SMS may come from another sender name, such as DASHTO.</p>}
      </div>
      <label className="block">
        <span className="mb-1.5 block text-xs font-semibold text-charcoal">Verification code (OTP)</span>
        <Input
          type="text"
          value={otp.code}
          onChange={(e) => otp.setCode(e.target.value.replace(/\D/g, "").slice(0, otpLength))}
          maxLength={otpLength}
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label={`${otpLength}-digit verification code`}
          placeholder={"•".repeat(otpLength)}
          className="h-12 text-center text-lg font-bold tracking-[0.5em] text-navy"
        />
      </label>
      <p className="text-xs text-slate">
        {otp.expiresIn > 0 ? `Code expires in ${formatCountdown(otp.expiresIn)}` : "Code expired — request a new one."}
      </p>
      <button
        disabled={otp.verifying}
        className="w-full rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60"
      >
        {otp.verifying ? "Verifying…" : submitLabel}
      </button>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button type="button" onClick={otp.reset} className="font-semibold text-navy hover:text-gold">
          {otp.channel === "phone" ? "Change number" : "Change email"}
        </button>
        <button
          type="button"
          disabled={!otp.canResend || otp.sending}
          onClick={() => void otp.send(destination, otp.channel)}
          className="font-semibold text-gold hover:underline disabled:text-slate disabled:no-underline"
        >
          {otp.canResend ? "Resend code" : `Resend in ${otp.resendIn}s`}
        </button>
      </div>
    </form>
  );
}
