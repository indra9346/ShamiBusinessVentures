import type { Product } from "@/lib/data";
import { dayLabel, preorderBy } from "@/lib/preorder";

/** "Upcoming stock · arriving by 16 Dec" under an upcoming-stock line (ready and upcoming stock are separate lines). */
export const upcomingLineText = (by: string) => `Upcoming stock · arriving by ${by}`;

/**
 * A cart or checkout line of upcoming stock (client, 14 Dec 2026: "Do separately upcoming stock"): when its units
 * arrive. Nothing for a line of ready stock: it never waits for goods.
 */
export function PreorderSplit({ product, qty, upcoming, className }: { product: Product; qty: number; upcoming: boolean; className?: string }) {
  if (!upcoming || qty <= 0) return null;
  // The lots are taken earliest first: the line's units are in by the date where the arriving detail covers them.
  const by = dayLabel(preorderBy(product.incomingDetail, qty, product.incomingBy ?? null));
  return (
    <p className={className ?? "max-w-[14rem] text-[11px] font-semibold text-amber-800"} data-upcoming-line="">
      {upcomingLineText(by)}
    </p>
  );
}

/** The units of these lines that arrive later (the upcoming-stock lines), and the latest date among them. */
export function preorderPart(lines: { product: Product; qty: number; upcoming?: boolean }[]) {
  let qty = 0;
  let by = "";
  let godown = "";
  for (const line of lines) {
    if (!line.upcoming || line.qty <= 0) continue;
    qty += line.qty;
    const lineBy = preorderBy(line.product.incomingDetail, line.qty, line.product.incomingBy ?? null) ?? "";
    if (lineBy > by) by = lineBy;
    godown ||= line.product.incomingGodown ?? "";
  }
  return { qty, by, godown };
}

