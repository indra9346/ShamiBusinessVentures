import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { CheckCircle2, Circle, Truck } from "lucide-react";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatusBadge } from "@/components/panel/widgets";
import { accountNav } from "@/lib/account-nav";
import { orderStages } from "@/lib/data";
import { useApp } from "@/lib/store";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { orderTone, orderToneClass } from "@/lib/order-status-tone";
import { orderBelongsToUser } from "@/lib/account-identity";
import { usePickupSettings } from "@/lib/pickup-points";
import { PickupPointCard } from "@/components/site/PickupPointCard";

export const Route = createFileRoute("/account/track")({
  head: () => ({
    meta: [
      { title: "Track Order | Shami Business Ventures" },
      {
        name: "description",
        content: "Track the live status and pickup details of your Shami orders.",
      },
      { property: "og:title", content: "Track Order | Shami" },
      { property: "og:description", content: "Live order tracking with delivery stage timeline." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountTrack,
});

function AccountTrack() {
  const { user, orders } = useApp();
  const myOrders = useMemo(
    () => orders.filter((order) => orderBelongsToUser(order, user)),
    [orders, user],
  );
  const active = myOrders.filter((o) => o.status !== "Cancelled");
  const [selected, setSelected] = useState(active[0]?.id ?? "");
  const order = myOrders.find((o) => o.id === selected) ?? active[0];
  const currentIdx = order ? orderStages.indexOf(order.status) : -1;
  const pickup = usePickupSettings();

  return (
    <PanelLayout
      items={accountNav}
      tone="customer"
      title="Track Orders"
      subtitle="Live status of your shipments"
    >
      {/* Client, 19 Dec 2026: "buggy dropdown when no orders". The list is there only when there is something to choose. */}
      <Panel
        {...(order ? { title: active.length > 1 ? "Select an Order" : "Your order" } : {})}
        action={active.length > 1 && (
          <Select value={order?.id ?? ""} onValueChange={setSelected}>
            <SelectTrigger className="h-9 w-56">
              <SelectValue placeholder="Select order" />
            </SelectTrigger>
            <SelectContent>
              {active.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      >
        {!order ? (
          <div className="grid justify-items-center gap-2 px-2 py-8 text-center" data-track-empty="">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-ivory ring-1 ring-border"><Truck className="h-6 w-6 text-gold" aria-hidden /></span>
            <p className="mt-1 text-base font-bold text-navy">No orders to track yet</p>
            <p className="text-sm text-slate">Place an order and follow it here.</p>
            <Link to="/shop" className="mt-2 inline-flex h-10 items-center rounded-md bg-navy px-5 text-sm font-semibold text-white hover:bg-midnight">Browse products</Link>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-navy">{order.id}</p>
                <p className="text-xs text-slate">
                  Placed on {order.date} · {order.items.length} item(s)
                </p>
              </div>
              <StatusBadge status={order.status} />
            </div>

            {order.status === "Cancelled" ? (
              <p className={cn("rounded-md border px-3 py-2 text-sm text-danger", orderToneClass(order.status, "tile"))}>
                This order was cancelled and is no longer being tracked.
              </p>
            ) : (
              <ol className="space-y-4">
                {orderStages.map((s, i) => {
                  // The order colours: done stages green; the stage it is at sits on its status's tint, and stays
                  // yellow while the order still waits for payment or the office (Placed).
                  const waiting = i === currentIdx && orderTone(order.status) === "pending";
                  return (
                    <li
                      key={s}
                      className={cn(
                        "flex gap-3",
                        i === currentIdx && cn("-mx-2 rounded-md border px-2 py-1.5", orderToneClass(order.status, "tile")),
                      )}
                    >
                      {i <= currentIdx ? (
                        <CheckCircle2 className={cn("mt-0.5 h-4 w-4 shrink-0", waiting ? "text-yellow-600" : "text-emerald-600")} />
                      ) : (
                        <Circle className="mt-0.5 h-4 w-4 shrink-0 text-border" />
                      )}
                      <div className="min-w-0">
                        <p
                          className={cn(
                            "text-sm font-semibold",
                            i <= currentIdx ? "text-navy" : "text-slate",
                          )}
                        >
                          {s}
                        </p>
                        <p className="text-xs text-slate">
                          {i <= currentIdx ? order.date : "Pending"}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {pickup.homeDelivery ? (
              <div className="rounded-lg border border-border bg-ivory p-4">
                <p className="flex items-center gap-2 text-sm font-semibold text-navy">
                  <Truck className="h-4 w-4 text-gold" /> Home delivery
                </p>
                <p className="mt-1 text-xs text-slate">
                  Delivering to {order.address}, {order.city}, {order.state} {order.pin}
                </p>
              </div>
            ) : (
              <PickupPointCard pin={order.pin} heading="Collect this order from" />
            )}
          </div>
        )}
      </Panel>
    </PanelLayout>
  );
}
