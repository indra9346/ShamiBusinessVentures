import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

/*
 * Head office comes to know of new godown stock counts (client, 14 Dec 2026: "once from respective godowns any one of
 * the partners updates the stock from their end, then this should come to know … just by the admin"). How many counts
 * head office has not seen yet shows on the Stock Counts menu item, and each new one pops up unless Stock Counts is open.
 * Read every 30 seconds, and at once when Stock Counts marks counts seen (the "gb-stock-counts-seen" event).
 */

export type NewStockCount = { id: string; product_name: string; branch_id: string; counted: number; counted_by_name: string; created_at: string; godown: string };
export const STOCK_COUNTS_SEEN_EVENT = "gb-stock-counts-seen";

export function useNewStockCounts(enabled: boolean, onNew?: (count: NewStockCount) => void) {
  const [unseen, setUnseen] = useState(0);
  const heard = useRef(onNew);
  heard.current = onNew;
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let godowns: Map<string, string> | null = null;
    const read = async () => {
      if (!godowns) {
        const { data: branches } = await supabase.from("branches").select("id,name");
        godowns = new Map((branches ?? []).map((branch) => [branch.id, branch.name]));
      }
      const { data, error } = await supabase.from("stock_counts").select("id,product_name,branch_id,counted,counted_by_name,created_at")
        .is("seen_at", null).eq("kind", "check").order("created_at", { ascending: false }).limit(100);
      if (!live || error) return; // before the 14 Dec 2026 database update there is no seen_at: no count shows
      const rows = (data ?? []).map((row) => ({ ...row, counted: Number(row.counted), godown: godowns?.get(row.branch_id) ?? row.branch_id })) as NewStockCount[];
      if (known.current) for (const row of rows) if (!known.current.has(row.id)) heard.current?.(row);
      known.current = new Set(rows.map((row) => row.id));
      setUnseen(rows.length);
    };
    void read();
    const timer = setInterval(() => void read(), 30_000);
    const now = () => void read();
    window.addEventListener(STOCK_COUNTS_SEEN_EVENT, now);
    return () => { live = false; clearInterval(timer); window.removeEventListener(STOCK_COUNTS_SEEN_EVENT, now); };
  }, [enabled]);
  return unseen;
}
