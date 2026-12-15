import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
 * Highlighters for the report pages (client, 14 Dec 2026: "use like markers and highlighters accurately at relevant
 * areas data"): a marker stroke behind the lower part of the words, like a pen on the office's book. Green = profit,
 * red = late or a loss, amber = money still due, sky = rotation (T.O.T), yellow = the words searched for.
 */
const STROKE = { green: "#bbf7d0", red: "#fecaca", amber: "#fde68a", sky: "#bae6fd", yellow: "#fef08a" } as const;
export type MarkTone = keyof typeof STROKE;

export function Marker({ tone, children, className, title }: { tone: MarkTone; children: ReactNode; className?: string; title?: string }) {
  const c = STROKE[tone];
  return (
    <span data-marker={tone} title={title} className={cn("rounded-[3px] px-1 [box-decoration-break:clone] [-webkit-box-decoration-break:clone]", className)}
      style={{ backgroundImage: `linear-gradient(to bottom, transparent 36%, ${c} 36%, ${c} 94%, transparent 94%)` }}>
      {children}
    </span>
  );
}

/** The words searched for, marked wherever they appear in the text (any case). */
export function Hl({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase();
  if (!needle || !text) return <>{text}</>;
  const low = text.toLowerCase();
  const out: ReactNode[] = [];
  let at = 0;
  for (let i = low.indexOf(needle); i !== -1; i = low.indexOf(needle, at)) {
    if (i > at) out.push(text.slice(at, i));
    out.push(<mark key={i} data-search-mark="" className="rounded-[2px] bg-yellow-300/80 px-px text-inherit">{text.slice(i, i + needle.length)}</mark>);
    at = i + needle.length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
