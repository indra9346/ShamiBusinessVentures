import { useEffect } from "react";
import { ChevronDown, Smartphone } from "lucide-react";
import { UPI_APP_MARKS, UpiMark } from "@/components/site/UpiMarks";
import { upiAppLinks } from "@/lib/upi-pay";
import { PAY_RETURNED_EVENT, rememberPayReturn, takePayReturn } from "@/lib/upi-return";

/*
 * The UPI app buttons on the pay screen: each app's own mark in its colours, as large tiles that
 * are easy to tap with a thumb.
 */

/**
 * One-tap UPI app buttons. `returnTo` is the pay panel's id: after paying, the customer comes back to it (its QR and
 * UTR box), whether the browser kept the page or reloaded it.
 */
export function UpiAppButtons({ uri, returnTo }: { uri: string; returnTo?: string }) {
  useEffect(() => {
    const comeBack = () => {
      if (document.visibilityState !== "visible") return;
      const target = takePayReturn();
      if (!target) return;
      // After the browser has laid the page out again.
      window.setTimeout(() => {
        document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" });
        window.dispatchEvent(new CustomEvent(PAY_RETURNED_EVENT, { detail: target }));
      }, 150);
    };
    comeBack();
    document.addEventListener("visibilitychange", comeBack);
    window.addEventListener("pageshow", comeBack);
    return () => {
      document.removeEventListener("visibilitychange", comeBack);
      window.removeEventListener("pageshow", comeBack);
    };
  }, []);
  // 23 Nov 2026 (owner): PhonePe and others can decline a website's payment link "for security reasons" at any amount
  // (no money is taken). The buttons stay as a one-tap extra, folded away, with what to do if the app declines.
  return (
    <details className="group rounded-lg border border-border bg-white">
      <summary className="flex h-11 cursor-pointer list-none items-center gap-2 px-3 text-xs font-semibold text-navy select-none [&::-webkit-details-marker]:hidden">
        <Smartphone className="h-4 w-4 text-gold" aria-hidden /> <span className="flex-1">Open my UPI app</span>
        <ChevronDown className="h-4 w-4 text-slate transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <p className="px-3 pb-2 text-[11px] text-slate">If the app declines it, no money is taken: pay by our UPI ID instead.</p>
    <div className="grid grid-cols-4 gap-2 px-3 pb-3">
      {upiAppLinks(uri).map((link) => {
        const Mark = UPI_APP_MARKS[link.app] ?? UpiMark;
        return (
          <a
            key={link.app}
            href={link.href}
            onClick={() => { if (returnTo) rememberPayReturn(returnTo); }}
            className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-1 py-2 text-center shadow-xs transition-colors hover:border-gold active:bg-ivory"
          >
            <span data-no-translate className="overflow-hidden rounded-[10px] ring-1 ring-black/5">
              <Mark />
            </span>
            <span className="text-[11px] font-semibold leading-tight text-navy">{link.app}</span>
          </a>
        );
      })}
    </div>
    </details>
  );
}
