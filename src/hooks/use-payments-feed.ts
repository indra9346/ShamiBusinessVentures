import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import type { StatPayment } from "@/lib/admin-report-stats";

const PAGE = 1000;

/**
 * Every payment record (paid and refunded) with the time it was recorded, kept live. Null until read, or when it
 * cannot be read: the reports then fall back to the orders' own paid amounts.
 */
export function usePaymentsFeed(): StatPayment[] | null {
  const [payments, setPayments] = useState<StatPayment[] | null>(null);
  useEffect(() => {
    if (STATIC_DATA_MODE) return;
    let active = true;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const mine = ++revision;
      const rows: StatPayment[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from("payments").select("order_id,amount,status,method,created_at")
          .order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + PAGE - 1);
        if (!active || mine !== revision) return;
        if (error) { console.error("Could not load payments for the reports", error); return; }
        for (const row of data ?? []) {
          if (!row.order_id) continue;
          rows.push({ orderId: row.order_id, amount: Number(row.amount) || 0, status: row.status, method: row.method || "", createdAt: row.created_at });
        }
        if ((data?.length ?? 0) < PAGE) break;
      }
      setPayments(rows);
    };
    const refreshSoon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 300);
    };
    void load();
    const channel = supabase.channel(`report-payments-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, refreshSoon)
      .subscribe();
    return () => {
      active = false;
      ++revision;
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, []);
  return payments;
}
