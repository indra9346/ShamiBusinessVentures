import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useHydrated, useKeepEarlyInput } from "@/hooks/use-hydrated";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AuthCard } from "@/components/site/AuthCard";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { useApp } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";
import { signInProvisionedAccount } from "@/lib/provisioned-auth";
import { startAdminIdleClock } from "@/lib/admin-idle";
import { checkInAdminDevice, forgetRefusal, takeRefusal, type DeviceRefusal } from "@/lib/admin-devices";
import { AdminDeviceRefused } from "@/components/panel/AdminDevices";

export const Route = createFileRoute("/admin/login")({
  head: () => ({
    meta: [
      { title: "Admin Login | Shami Business Ventures" },
      {
        name: "description",
        content: "Administrator sign-in with a provisioned email and password.",
      },
      { property: "og:title", content: "Admin Login | Shami" },
      {
        property: "og:description",
        content: "Restricted access to the marketplace control centre.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminLogin,
});

function AdminLogin() {
  const { login, logout, user } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const hydrated = useHydrated();
  const emailRef = useKeepEarlyInput(setEmail);
  const passwordRef = useKeepEarlyInput(setPassword);
  // Admin devices (15 Dec 2026): a device that is not on the admin portal's list is shown why here, after signing in
  // or when an admin page sent it back (the refusal is kept in this tab).
  const [refusal, setRefusal] = useState<(DeviceRefusal & { email: string }) | null>(null);
  const deviceFlow = useRef(false);
  useEffect(() => {
    const kept = takeRefusal();
    if (kept) setRefusal(kept);
  }, []);

  // Already signed in: go to the panel, but only with a real session (never on a stale memory).
  useEffect(() => {
    if (user?.role !== "admin" || deviceFlow.current || refusal) return;
    let active = true;
    if (STATIC_DATA_MODE) {
      navigate({ to: "/admin/dashboard", replace: true });
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (active && data.session?.user) navigate({ to: "/admin/dashboard", replace: true });
    });
    return () => { active = false; };
  }, [user?.role, navigate, refusal]);

  /** This device is not on the list: show why (its sign-in was already ended by the database). */
  const refuse = async (found: DeviceRefusal, cleanEmail: string) => {
    setRefusal({ ...found, email: cleanEmail });
    if (!STATIC_DATA_MODE) await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    logout();
  };

  const finish = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    deviceFlow.current = true;
    try {
      if (STATIC_DATA_MODE) {
        const cleanEmail = email.trim().toLowerCase();
        const device = await checkInAdminDevice();
        if (device && !device.ok) { await refuse(device, cleanEmail); return; }
        login({ name: cleanEmail.split("@")[0] || "Admin", email: cleanEmail, role: "admin" });
        toast.info("Static preview sign-in", {
          description: "This preview does not authenticate against production.",
        });
        navigate({ to: "/admin/dashboard", replace: true });
        return;
      }

      const account = await signInProvisionedAccount(email, password, "admin");
      if (!account) return;
      const device = await checkInAdminDevice();
      if (device && !device.ok) { await refuse(device, email.trim().toLowerCase()); return; }
      startAdminIdleClock(account.id);
      login({ ...account, role: "admin" });
      if (device?.ok && device.fresh && device.limit > 0) {
        // With a device limit the sign-in had no admin rights until this check-in, so anything loaded while signing
        // in came back empty: open the panel as a fresh page.
        window.location.assign("/admin/dashboard");
        return;
      }
      toast.success("Signed in to the admin panel");
      navigate({ to: "/admin/dashboard", replace: true });
    } finally {
      deviceFlow.current = false;
      setSubmitting(false);
    }
  };

  /** This device took an allowed device's place with an email code. */
  const deviceSwapped = (userId: string) => {
    forgetRefusal();
    if (STATIC_DATA_MODE) {
      const cleanEmail = (refusal?.email || email).trim().toLowerCase();
      login({ name: cleanEmail.split("@")[0] || "Admin", email: cleanEmail, role: "admin" });
      setRefusal(null);
      navigate({ to: "/admin/dashboard", replace: true });
      return;
    }
    startAdminIdleClock(userId);
    // A fresh page: the panel loads with the new sign-in from the start.
    window.location.assign("/admin/dashboard");
  };

  if (refusal) {
    return (
      <AuthCard title="Admin Login" subtitle={refusal.reason === "signed-out" ? "This device's sign-in has ended." : "Only the devices on the admin portal's list can use it."}>
        <AdminDeviceRefused refusal={refusal} email={refusal.email} onDone={deviceSwapped}
          onBack={() => { forgetRefusal(); setRefusal(null); }} />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Admin Login"
      subtitle="Use the administrator email and password provisioned for you. Public admin registration is disabled."
    >
      <form autoComplete="off" method="post" onSubmit={(event) => void finish(event)} className="space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-charcoal">
            Administrator email
          </span>
          <Input
            ref={emailRef}
            required
            type="email"
            name="admin_login_identifier"
            autoComplete="off"
            placeholder=""
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-charcoal">Password</span>
          <PasswordInput
            ref={passwordRef}
            required
            name="admin_login_secret"
            autoComplete="new-password"
            placeholder=""
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={submitting || !hydrated}
          className="w-full rounded-md bg-navy py-3 text-sm font-semibold text-white transition-colors hover:bg-midnight disabled:opacity-60"
        >
          {submitting ? "Signing in…" : "Sign in to Admin Panel"}
        </button>
        <p className="text-xs text-slate">
          Admin access requires an existing Supabase Auth account with an administrator role, on a device
          the admin portal allows. A code by email is used only for a new device to take an allowed one&apos;s place.
        </p>
        <Link
          to="/reset-password"
          className="inline-block text-sm font-semibold text-gold hover:underline"
        >
          Forgot password? Reset it by email
        </Link>
      </form>
    </AuthCard>
  );
}
