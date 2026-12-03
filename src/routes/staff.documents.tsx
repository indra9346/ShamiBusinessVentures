import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";
import { SignerDocuments } from "@/components/signing/SignerDocuments";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/staff/documents")({
  head: () => ({ meta: [{ title: "Documents to sign | Grain Bazar Staff" }, { name: "robots", content: "noindex" }] }),
  component: StaffDocuments,
});

/**
 * The employee's documents from head office (3 Dec 2026): appointment letter, handover sheets, code of conduct. Signed
 * on any phone they are signed in on: unlike attendance, it needs no registered godown device. Only an active employee
 * stays; anyone else goes to the staff sign-in, as on the staff home.
 */
function StaffDocuments() {
  const navigate = useNavigate();
  const [me, setMe] = useState<{ name: string; godown: string } | null>(null);
  useEffect(() => {
    void (async () => {
      const { data: session } = await supabase.auth.getSession();
      const userId = session.session?.user.id;
      if (!userId) { navigate({ to: "/staff/login", replace: true }); return; }
      const { data: employee } = await supabase.from("staff_employees").select("name,branch_id,status").eq("user_id", userId).maybeSingle();
      if (!employee || employee.status !== "active") { await supabase.auth.signOut({ scope: "local" }); navigate({ to: "/staff/login", replace: true }); return; }
      const { data: branch } = await supabase.from("branches").select("name").eq("id", employee.branch_id).maybeSingle();
      setMe({ name: employee.name, godown: branch?.name ?? employee.branch_id });
    })();
  }, [navigate]);

  if (!me) {
    return <div className="grid min-h-screen place-items-center bg-panel text-sm text-slate"><span className="inline-flex items-center gap-2"><RefreshCw className="h-4 w-4 animate-spin" /> Opening your documents…</span></div>;
  }
  return (
    <div className="min-h-screen bg-[oklch(0.972_0.004_258)] pb-10">
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link to="/staff" aria-label="Back to the staff home" className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border text-navy hover:border-gold hover:text-gold">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <LogoMark className="h-9 w-9 shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold leading-tight text-navy">Documents to sign</p>
              <p className="truncate text-xs leading-tight text-slate">{`${me.name} · ${me.godown}`}</p>
            </div>
          </div>
          <LanguageSwitcher compact />
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-4">
        <SignerDocuments signer="staff" />
      </main>
    </div>
  );
}
