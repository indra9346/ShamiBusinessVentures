import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { adminNameProblem, tidyName } from "@/lib/admin-name-rules";

/** Saves the signed-in administrator's own name (client, 30 Dec 2026). Returns what went wrong, or "" when saved. */
export async function saveAdminName(userId: string, typed: string): Promise<string> {
  const problem = adminNameProblem(typed);
  if (problem) return problem;
  if (STATIC_DATA_MODE) return "";
  // The row comes back only when it was really changed: a refused change is otherwise silent.
  const { data, error } = await supabase.from("profiles").update({ full_name: tidyName(typed) }).eq("id", userId).select("full_name").maybeSingle();
  if (error || data?.full_name !== tidyName(typed)) return "The name could not be saved. Check your internet and try again.";
  return "";
}
