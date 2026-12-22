import { Link } from "@tanstack/react-router";
import { MessageCircle } from "lucide-react";

/** "Looking for a custom bulk quote?" as one quiet strip above the footer (client's design, 19 Dec 2026). */
export function SupplyDeskStrip() {
  return (
    <div className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card/70 px-3 py-3 text-xs text-charcoal sm:justify-start">
      <span>Looking for a custom bulk quote?</span>
      <Link to="/contact" className="inline-flex items-center gap-1.5 rounded-full bg-gold/20 px-3 py-1.5 font-semibold text-navy transition-colors hover:bg-gold/35">
        <MessageCircle className="h-3.5 w-3.5 text-gold-ink" aria-hidden /> Talk to our supply desk
      </Link>
    </div>
  );
}
