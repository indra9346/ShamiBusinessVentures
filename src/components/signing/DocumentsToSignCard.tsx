import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronRight, FileSignature } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

/**
 * "2 documents to sign" on the staff app and the partner dashboard (3 Dec 2026), opening their Documents page. With
 * nothing waiting it stays as a quiet link on the staff app (their only way in), and hides on the partner dashboard
 * (the partner menu has it). Hidden too while the database has no documents yet.
 */
export function DocumentsToSignCard({ to, quietWhenNone }: { to: "/staff/documents" | "/partner/documents"; quietWhenNone: boolean }) {
  const [waiting, setWaiting] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    void supabase.from("sign_documents").select("id", { count: "exact", head: true }).eq("status", "sent").then(({ count, error }) => {
      if (!stop) setWaiting(error ? null : count ?? 0);
    });
    return () => { stop = true; };
  }, []);
  if (waiting === null || (waiting === 0 && !quietWhenNone)) return null;
  const some = waiting > 0;
  return (
    <Link to={to} data-testid="documents-to-sign-card"
      className={cn("flex items-center gap-3 rounded-2xl border p-4 shadow-sm hover:border-gold", some ? "border-2 border-amber-400 bg-amber-50" : "border-border bg-card")}>
      <FileSignature className={cn("h-7 w-7 shrink-0", some ? "text-amber-700" : "text-navy")} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold text-navy">{some ? (waiting === 1 ? "1 document to sign" : `${waiting} documents to sign`) : "Documents to sign"}</span>
        <span className="block text-xs text-slate">{some ? "Head office has sent you a document. Read it and sign with your finger." : "Nothing waiting. Your signed documents are here."}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-slate" />
    </Link>
  );
}
