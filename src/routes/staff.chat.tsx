import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/staff/chat")({
  head: () => ({ meta: [{ title: "Chat with head office | Grain Bazar Staff" }, { name: "robots", content: "noindex" }] }),
  component: StaffChat,
});

/**
 * The godown employee's chat with head office (owner, 7 Dec 2026: "Chat Box option in app"). Any phone they are signed
 * in on, like their documents. Only an active employee stays; anyone else goes to the staff sign-in.
 */
function StaffChat() {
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
    return <div className="grid min-h-screen place-items-center bg-panel text-sm text-slate"><span className="inline-flex items-center gap-2"><RefreshCw className="h-4 w-4 animate-spin" /> Opening the chat…</span></div>;
  }
  return (
    <div className="flex min-h-screen flex-col bg-[oklch(0.972_0.004_258)]">
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link to="/staff" aria-label="Back to the staff home" className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border text-navy hover:border-gold hover:text-gold">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <LogoMark className="h-9 w-9 shrink-0" />
            <div className="min-w-0">
              <p className="truncate text-sm font-extrabold leading-tight text-navy">Chat with head office</p>
              <p className="truncate text-xs leading-tight text-slate">{`${me.name} · ${me.godown}`}</p>
            </div>
          </div>
          <LanguageSwitcher compact />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 py-4">
        <ChatPanel className="h-[calc(100vh-7.5rem)] min-h-[22rem]" intro="Write to head office: stock, lorries, attendance or anything else. Head office answers here." />
      </main>
    </div>
  );
}
