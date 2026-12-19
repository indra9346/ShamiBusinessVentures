import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { pageHead, SITE_NAME } from "@/lib/seo";
import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { showAuthNotice } from "@/components/site/AuthNotice";
import { AuthCard, CustomerAuthTabs } from "@/components/site/AuthCard";
import { AUTH_SLOT, OtpRequestStep, OtpVerifyStep } from "@/components/site/OtpForm";
import { clearTypedSignIn, typedSignIn, useEmailOtp } from "@/lib/otp";
import { cn } from "@/lib/utils";
import { useApp } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/login")({
  validateSearch: z.object({
    next: z.enum(["/checkout"]).optional(),
    productId: z.string().optional(),
  }),
  head: () => pageHead({ title: `Customer Login | ${SITE_NAME}`, description: "Sign in with an email or phone OTP to track orders, manage addresses and download GST invoices.", path: "/login", noindex: true }),
  component: LoginPage,
});

function LoginPage() {
  const { login, user, authReady } = useApp();
  const navigate = useNavigate();
  const { next, productId } = Route.useSearch();
  // Already signed in as a customer (e.g. after a refresh): carry straight on.
  useEffect(() => {
    if (!authReady || user?.role !== "customer" || user.guest) return;
    if (next === "/checkout") void navigate({ to: "/checkout", search: { productId }, replace: true });
    else void navigate({ to: "/", replace: true });
  }, [authReady, user?.role, next, productId, navigate]);
  const [email, setEmail] = useState(typedSignIn.email);
  const [phone, setPhone] = useState(typedSignIn.phone);
  // A sign-in request must never create an account. Customer accounts are
  // created only through /register, where the profile is collected.
  const otp = useEmailOtp({ shouldCreateUser: false, requiredRole: "customer", initialChannel: typedSignIn.channel });
  const destination = otp.channel === "phone" ? phone : email.trim();

  const finish = async () => {
    const ok = await otp.verify();
    if (!ok) return;
    const clean = email.trim().toLowerCase();
    const { data: { user: authUser } } = await supabase.auth.getUser();
    let name =
      otp.channel === "phone"
        ? "Customer"
        : clean.split("@")[0]!.replace(/[._]/g, " ");
    let userPhone = otp.channel === "phone" ? `+91${phone.replace(/\D/g, "").slice(-10)}` : "";
    let userEmail = otp.channel === "email" ? clean : (authUser?.email ?? "");

    if (authUser?.id) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("full_name, phone, email, status")
        .eq("id", authUser.id)
        .maybeSingle();

      if (profileError || !profile) {
        await supabase.auth.signOut({ scope: "local" });
        showAuthNotice("Could not verify your customer profile", profileError?.message ?? "Contact Shami support to restore your account profile.");
        return;
      }
      if (!["active", "approved"].includes((profile.status ?? "").trim().toLowerCase())) {
        await supabase.auth.signOut({ scope: "local" });
        showAuthNotice("This customer account is not active", "Contact Shami support if you think this is a mistake.");
        return;
      }

      if (profile.full_name) name = profile.full_name;
      if (profile.phone) userPhone = profile.phone;
      if (profile.email) userEmail = profile.email;
      const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
      if (!userPhone) {
        userPhone = authUser.phone || (meta["phone"] as string) || "";
      }
      if ((!name || name === "Customer") && meta["full_name"]) {
        name = meta["full_name"] as string;
      }
    }

    clearTypedSignIn();
    login({
      ...(authUser?.id ? { id: authUser.id } : {}),
      name,
      email: userEmail,
      role: "customer",
      ...(userPhone ? { phone: userPhone } : {}),
    });
    toast.success(otp.channel === "phone" ? "Mobile number verified" : "Email verified", {
      description: `Signed in as ${name}`,
    });
    if (next === "/checkout") {
      navigate({ to: "/checkout", search: { productId }, replace: true });
    } else {
      // Signed in: straight to the home page to start shopping.
      navigate({ to: "/", replace: true });
    }
  };

  return (
    <AuthCard
      title="Customer Login"
      subtitle="Log in with your email or phone number"
      tabs={<CustomerAuthTabs current="login" search={{ next, productId }} />}
    >
      {otp.stage === "request" ? (
        <OtpRequestStep
          otp={otp}
          email={email}
          setEmail={setEmail}
          phone={phone}
          setPhone={setPhone}
          slot={
            // As tall as Sign up's name box, so the two tabs match; it also saves a new customer from "No account found".
            <Link to="/register" search={{ next, productId }} replace className={cn("flex flex-col justify-center rounded-md border border-dashed border-gold/50 bg-ivory px-3 text-xs leading-snug text-slate transition-colors hover:border-gold", AUTH_SLOT)}>
              <span className="text-sm font-semibold text-navy">New to Grain Bazar?</span>
              <span>Tap Sign up. No password needed.</span>
            </Link>
          }
        />
      ) : (
        <OtpVerifyStep
          destination={destination}
          otp={otp}
          submitLabel="Verify & Sign In"
          onSubmit={finish}
        />
      )}
    </AuthCard>
  );
}
