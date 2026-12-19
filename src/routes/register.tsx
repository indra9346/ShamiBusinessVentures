import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { pageHead, SITE_NAME } from "@/lib/seo";
import { useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { AuthCard, CustomerAuthTabs } from "@/components/site/AuthCard";
import { AUTH_SLOT, OtpRequestStep, OtpVerifyStep } from "@/components/site/OtpForm";
import { clearTypedSignIn, typedSignIn, useEmailOtp } from "@/lib/otp";
import { cn } from "@/lib/utils";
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
  const [email, setEmail] = useState(typedSignIn.email);
  const [phone, setPhone] = useState(typedSignIn.phone);
  const otp = useEmailOtp({ requiredRole: "customer", initialChannel: typedSignIn.channel });

  const finish = async () => {
    if (!await otp.verify()) return;
    const { data: { user: authUser } } = await supabase.auth.getUser();
    const cleanEmail = otp.channel === "email" ? email.trim().toLowerCase() : (authUser?.email || "");
    const cleanPhone = otp.channel === "phone" ? `+91${phone.replace(/\D/g, "").slice(-10)}` : (phone.trim() || undefined);
    let fullName = name.trim();
    let savedPhone = cleanPhone;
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

      // Someone who already had an account keeps its name and phone (only the office changes them): use what is saved.
      const { data: saved } = await supabase.from("profiles").select("full_name, phone").eq("id", authUser.id).maybeSingle();
      if (saved?.full_name?.trim()) fullName = saved.full_name.trim();
      if (saved?.phone?.trim()) savedPhone = saved.phone.trim();
      await supabase.auth.updateUser({
        data: {
          full_name: fullName,
          ...(savedPhone ? { phone: savedPhone } : {}),
        },
      }).catch(() => {/* ignore */});
    }
    clearTypedSignIn();
    login({
      ...(authUser?.id ? { id: authUser.id } : {}),
      name: fullName,
      email: cleanEmail,
      role: "customer",
      ...(savedPhone ? { phone: savedPhone } : {}),
    });
    toast.success("Your account is verified");
    if (next === "/checkout") void navigate({ to: "/checkout", search: { productId }, replace: true });
    else void navigate({ to: "/", replace: true });
  };

  return (
    <AuthCard
      title="Create Account"
      subtitle="Sign up with your email or phone number"
      tabs={<CustomerAuthTabs current="signup" search={{ next, productId }} />}
    >
      {otp.stage === "request" ? (
        <OtpRequestStep
          otp={otp}
          email={email}
          setEmail={setEmail}
          phone={phone}
          setPhone={setPhone}
          metadata={{ full_name: name.trim(), phone: phone.trim() }}
          purpose="verify"
          slot={
            <label className={cn("block", AUTH_SLOT)}>
              <span className="mb-1.5 block text-xs font-semibold text-charcoal">Full name</span>
              <Input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="h-11" />
            </label>
          }
        />
      ) : (
        <OtpVerifyStep
          destination={otp.channel === "phone" ? phone : email}
          otp={otp}
          submitLabel="Verify and Create Account"
          onSubmit={finish}
        />
      )}
    </AuthCard>
  );
}
