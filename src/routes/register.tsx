import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { pageHead, SITE_NAME } from "@/lib/seo";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { AuthCard, CustomerAuthTabs } from "@/components/site/AuthCard";
import { OtpRequestStep, OtpVerifyStep } from "@/components/site/OtpForm";
import { useEmailOtp } from "@/lib/otp";
import { useApp } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/register")({
  // Like /login: someone who signs up on the way to checkout goes on to checkout.
  validateSearch: z.object({
    next: z.enum(["/checkout"]).optional(),
    productId: z.string().optional(),
  }),
  head: () => pageHead({ title: `Create Account | ${SITE_NAME}`, description: "Register as a buyer for bulk and retail rice, sugar and oil.", path: "/register", noindex: true }),
  component: RegisterPage,
});

function RegisterPage() {
  const { login } = useApp();
  const navigate = useNavigate();
  const { next, productId } = Route.useSearch();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const otp = useEmailOtp({ requiredRole: "customer" });

  const finish = async () => {
    if (!await otp.verify()) return;
    const { data: { user: authUser } } = await supabase.auth.getUser();
    const cleanEmail = otp.channel === "email" ? email.trim().toLowerCase() : (authUser?.email || "");
    const cleanPhone = otp.channel === "phone" ? `+91${phone.replace(/\D/g, "").slice(-10)}` : (phone.trim() || undefined);
    if (authUser?.id) {
      try {
        const rpcCaller = supabase.rpc as unknown as (name: string, args: Record<string, unknown>) => Promise<{ error: unknown }>;
        await rpcCaller("save_profile", {
          _full_name: name.trim(),
          _phone: cleanPhone || "",
        });
      } catch {
        // Fallback to table upsert
      }
      try {
        await supabase.from("profiles").upsert({
          id: authUser.id,
          full_name: name.trim(),
          ...(cleanEmail ? { email: cleanEmail } : {}),
          ...(cleanPhone ? { phone: cleanPhone } : {}),
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        console.warn("Profile upsert on register:", err);
      }

      await supabase.auth.updateUser({
        data: {
          full_name: name.trim(),
          ...(cleanPhone ? { phone: cleanPhone } : {}),
        },
      }).catch(() => {/* ignore */});
    }
    login({
      ...(authUser?.id ? { id: authUser.id } : {}),
      name: name.trim(),
      email: cleanEmail,
      role: "customer",
      ...(cleanPhone ? { phone: cleanPhone } : {}),
    });
    toast.success("Your account is verified");
    if (next === "/checkout") void navigate({ to: "/checkout", search: { productId }, replace: true });
    else void navigate({ to: "/", replace: true });
  };

  return <AuthCard title="Create Account" subtitle="Your name, and your email or phone number" tabs={<CustomerAuthTabs current="signup" search={{ next, productId }} />}>
    {otp.stage === "request" ? <div className="space-y-4">
      <label className="block"><span className="mb-1.5 block text-xs font-semibold text-charcoal">Full name</span><Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
      <OtpRequestStep otp={otp} email={email} setEmail={setEmail} phone={phone} setPhone={setPhone} metadata={{ full_name: name.trim(), phone: phone.trim() }} purpose="verify" submitLabel="Send OTP" />
    </div> : <OtpVerifyStep destination={otp.channel === "phone" ? phone : email} otp={otp} submitLabel="Verify and Create Account" onSubmit={() => void finish()} />}
  </AuthCard>;
}
