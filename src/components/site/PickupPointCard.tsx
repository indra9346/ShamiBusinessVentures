import { MapPin, Navigation, Phone, Store, Warehouse } from "lucide-react";
import type { ReactNode } from "react";
import { pickupPointForPin, pickupServesPin, usePickupSettings } from "@/lib/pickup-points";
import { cn } from "@/lib/utils";

/**
 * Where the customer collects this order: the godown serving the delivery PIN code, with its
 * address, instructions and a Google Maps "Get directions" link. Hidden once home delivery is on.
 */
export function PickupPointCard({ pin, className, heading = "Pick up your order from" }: {
  /** Delivery PIN code; null shows the default godown (no PIN known yet). */
  pin: string | null | undefined;
  className?: string;
  heading?: string;
}) {
  const settings = usePickupSettings();
  if (settings.homeDelivery) return null;
  const point = pickupPointForPin(settings, pin);
  if (!point) return null;
  const servesPin = pickupServesPin(point, pin);
  return (
    <section className={cn("rounded-lg border border-gold/40 bg-ivory/60 p-3.5 sm:p-4", className)} aria-label="Pickup location">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate">{heading}</p>
      <div className="mt-1.5 flex items-start gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy text-gold">
          <Warehouse className="h-4 w-4" />
        </span>
        <div className="min-w-0 space-y-1">
          <p className="font-bold text-navy">{point.name}</p>
          {point.address && (
            <p className="flex items-start gap-1 text-sm text-charcoal">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate" />
              <span>{point.address}</span>
            </p>
          )}
          {point.instructions && <p className="text-xs text-slate">{point.instructions}</p>}
          {point.phone && (
            <a href={`tel:${point.phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 text-xs font-semibold text-navy hover:text-gold">
              <Phone className="h-3.5 w-3.5" /> {point.phone}
            </a>
          )}
          {pin && !servesPin && (
            <p className="text-xs font-medium text-amber-800">
              Home delivery is not available yet. This is our nearest godown; we will call you to arrange pickup.
            </p>
          )}
        </div>
      </div>
      {point.mapUrl && (
        <a
          href={point.mapUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-semibold text-white hover:bg-midnight"
        >
          <Navigation className="h-4 w-4" /> Get directions
        </a>
      )}
    </section>
  );
}

/**
 * Pickup at checkout, in one card (client, 18 Dec 2026, about an option card and a godown card under it: "these 2 refer
 * to pickup. Can you combine and keep it simple?"): where, that it is free, directions and the phone. The Review step
 * shows the same box without the notes ("have a container view for pick up, just like above address").
 */
export function PickupSummaryCard({ pin, fallbackName, notes = false, comingSoon = false, className, children }: {
  /** Delivery PIN code: the godown serving it is named. */
  pin: string | null | undefined;
  /** The serving godown's name, when it has no pickup details of its own. */
  fallbackName?: string | undefined;
  /** The godown's own instructions, and that we call first for a PIN it does not serve (the address step). */
  notes?: boolean;
  comingSoon?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const settings = usePickupSettings();
  const point = pickupPointForPin(settings, pin);
  const name = point?.name || fallbackName || "Our godown";
  const callFirst = Boolean(notes && point && pin && !pickupServesPin(point, pin));
  return (
    <section aria-label="Pickup location" data-pickup-card="" className={cn("rounded-lg border border-border bg-ivory/50 p-3 text-sm", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-1.5 text-xs font-bold tracking-wider text-gold uppercase"><Store className="h-3.5 w-3.5" aria-hidden /> Pickup</p>
        <span data-ship-price="" className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold tracking-wide text-white uppercase">Free</span>
      </div>
      <p className="mt-0.5 font-semibold break-words text-navy">{name}</p>
      {point?.address && <p className="break-words text-slate">{point.address}</p>}
      {(point?.mapUrl || point?.phone) && (
        <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 font-semibold text-navy">
          {point.mapUrl && (
            <a href={point.mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-gold">
              <Navigation className="h-4 w-4 text-gold" aria-hidden /> Directions
            </a>
          )}
          {point.phone && (
            <a href={`tel:${point.phone.replace(/[^\d+]/g, "")}`} aria-label={`Call the godown: ${point.phone}`} className="inline-flex items-center gap-1.5 hover:text-gold">
              <Phone className="h-4 w-4 text-gold" aria-hidden /> <span data-no-translate>{point.phone}</span>
            </a>
          )}
        </p>
      )}
      {callFirst && <p className="mt-2 text-xs font-medium text-amber-800">This is our nearest godown to you. We will call you to arrange the pickup.</p>}
      {notes && point?.instructions && <p className="mt-2 text-xs text-slate">{point.instructions}</p>}
      {comingSoon && <p className="mt-1 text-xs text-slate">Home delivery is coming soon.</p>}
      {children}
    </section>
  );
}
