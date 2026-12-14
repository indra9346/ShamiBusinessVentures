import { Check, CheckCheck } from "lucide-react";
import { COUNT_TICK_TEXT, countTick, type CountTick } from "@/lib/stock-counts";
import { cn } from "@/lib/utils";

const when = (iso: string) => `${new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} ${new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}`;

/**
 * A stock count's ticks, like WhatsApp (client, 14 Dec 2026): ✓ sent, ✓✓ seen by head office, blue ✓✓ checked by head
 * office. With `label` the words come after the ticks (who and when, once seen or checked).
 */
export function CountTicks({ row, label = false, className }: {
  row: { seen_at?: string | null; seen_by_name?: string | null; checked_at?: string | null; checked_by_name?: string | null };
  label?: boolean;
  className?: string;
}) {
  const tick = countTick(row);
  const who = tick === "checked" ? `${row.checked_by_name || "Head office"} · ${when(row.checked_at!)}`
    : tick === "seen" ? `${row.seen_by_name || "Head office"} · ${when(row.seen_at!)}` : "";
  const title = who ? `${COUNT_TICK_TEXT[tick]}: ${who}` : COUNT_TICK_TEXT[tick];
  const Icon = tick === "sent" ? Check : CheckCheck;
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold", tick === "checked" ? "text-sky-600" : "text-slate-500", className)}
      title={title} data-count-tick={tick}>
      <Icon className={cn("h-4 w-4 shrink-0", tick === "checked" && "stroke-[2.5]")} aria-label={COUNT_TICK_TEXT[tick]} />
      {label && <span>{COUNT_TICK_TEXT[tick]}{who && <span className="font-normal text-slate"> · {who}</span>}</span>}
    </span>
  );
}

/** The three ticks and what each means. */
export function TickLegend() {
  const one = (tick: CountTick) => {
    const Icon = tick === "sent" ? Check : CheckCheck;
    return (
      <span key={tick} className={cn("inline-flex items-center gap-1 font-semibold", tick === "checked" ? "text-sky-600" : "text-slate-500")} data-tick-legend-item={tick}>
        <Icon className={cn("h-4 w-4", tick === "checked" && "stroke-[2.5]")} aria-hidden />{COUNT_TICK_TEXT[tick]}
      </span>
    );
  };
  return <>{one("sent")}{one("seen")}{one("checked")}</>;
}
