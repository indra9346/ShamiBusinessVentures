import { inrPrecise } from "@/lib/data";
import { joinLines, type BillLine } from "@/lib/bill-batches";

/**
 * The same product on several lines of one bill (client, 21 Dec 2026: "option should be there to select 2 or 1"): a batch
 * for each line, or one batch of all of them at their average cost.
 */
export function JoinChoice({ name, productName, lines, joined, onChange }: {
  name: string; productName: string; lines: Pick<BillLine, "qty" | "taxable" | "lineTotal" | "unitExGst">[]; joined: boolean; onChange: (joined: boolean) => void;
}) {
  const whole = joinLines(lines);
  const option = (value: boolean, title: string, detail: string) => (
    <label className={`flex min-w-0 cursor-pointer items-start gap-2 rounded-md border p-2 ${joined === value ? "border-navy bg-white ring-1 ring-navy" : "border-border bg-white/70"}`}>
      <input type="radio" name={name} className="mt-0.5" checked={joined === value} onChange={() => onChange(value)} />
      <span className="min-w-0"><span className="block font-semibold text-navy">{title}</span><span className="block break-words text-slate">{detail}</span></span>
    </label>
  );
  return (
    <div className="grid gap-2 rounded-lg border border-gold/50 bg-ivory p-3 text-xs" data-join-choice="">
      <p className="font-semibold text-navy">{`${productName} is on ${lines.length} lines of this bill. How many batches?`}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {option(false, `${lines.length} batches`, `One for each line: ${lines.map((line) => `${line.qty} at ${inrPrecise(line.unitExGst)}`).join(", ")}`)}
        {option(true, "1 batch", `All ${whole.qty} together at the average cost, ${inrPrecise(whole.unitExGst)}`)}
      </div>
    </div>
  );
}
