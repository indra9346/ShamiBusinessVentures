import { Clock, PauseCircle } from "lucide-react";
import { orderRefusalTitle, type OrderPermission } from "@/lib/order-control-rules";
import { cn } from "@/lib/utils";

/*
 * What a shopper sees on the cart and checkout when they may not order now (5 Dec 2026): the store's pause, or a hold
 * on their account, or too many orders in a few minutes (with the time to try again). They can still browse; the words
 * are the database's own (the admin's reason is never shown).
 */
export function OrderBlockedNotice({ permission, className }: { permission: OrderPermission; className?: string }) {
  if (permission.allowed || !permission.message) return null;
  return (
    <div role="alert" className={cn("flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950", className)}>
      {permission.busy
        ? <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
        : <PauseCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />}
      <div>
        <p className="font-semibold">{orderRefusalTitle(permission)}</p>
        <p>{permission.message}</p>
      </div>
    </div>
  );
}
