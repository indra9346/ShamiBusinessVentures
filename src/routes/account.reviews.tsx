import { createFileRoute, Link } from "@tanstack/react-router";
import { PenLine, Star } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { FilterNote, Panel, scrollToSection, StatCard, StatusBadge } from "@/components/panel/widgets";
import { accountNav } from "@/lib/account-nav";
import { useApp, type Review } from "@/lib/store";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ratableProducts } from "@/lib/ratings";
import { isStorefrontProduct } from "@/lib/data";
import { ReviewDialog, Stars } from "@/components/reviews/Reviews";

export const Route = createFileRoute("/account/reviews")({
  head: () => ({
    meta: [
      { title: "Reviews & Ratings | Shami Business Ventures" },
      { name: "description", content: "Rate the products you bought, and see the ratings and reviews you gave." },
      { property: "og:title", content: "My Reviews | Shami" },
      { property: "og:description", content: "Your submitted product reviews and ratings." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountReviews,
});

function AccountReviews() {
  const { user, reviews, orders, products, deleteOwnReview } = useApp();
  // Products no longer on the shop keep their rating, without a link to a missing page.
  const onShop = new Set(products.filter(isStorefrontProduct).map((p) => p.id));
  const mine = user
    ? reviews.filter((r) => r.customerId === user.id || (!user.id && (r.customerId === user.email || r.customerId === user.phone)))
    : [];
  // Products of their handed-over orders (15 Dec 2026): rate each once; a rating can be changed.
  const myOrders = user ? orders.filter((order) => order.customerId === user.id || (!!user.email && order.email === user.email)) : [];
  const toRate = ratableProducts(myOrders, mine);
  const waiting = toRate.filter((line) => !line.review);
  const avg = mine.length ? Math.round((mine.reduce((s, r) => s + r.rating, 0) / mine.length) * 10) / 10 : 0;
  const [fiveStarOnly, setFiveStarOnly] = useState(false);
  const [editing, setEditing] = useState<{ productId: string; productName: string; review: Review | null } | null>(null);
  const shown = fiveStarOnly ? mine.filter((r) => r.rating === 5) : mine;
  const openList = (five: boolean) => {
    setFiveStarOnly(five);
    scrollToSection("my-reviews");
  };

  return (
    <PanelLayout items={accountNav} tone="customer" title="Reviews & Ratings" subtitle="Rate what you bought">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard onClick={() => scrollToSection("rate-products")} label="Waiting for your rating" value={String(waiting.length)} icon={PenLine} highlight />
        <StatCard onClick={() => openList(false)} label="Ratings Given" value={String(mine.length)} icon={Star} />
        <StatCard onClick={() => openList(false)} label="Average Rating Given" value={mine.length ? `${avg} / 5` : "—"} icon={Star} />
      </div>

      <Panel id="rate-products" title="Rate what you bought" className="mt-6">
        {toRate.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate">Products from your handed-over orders show here, to rate.</p>
        ) : (
          <ul className="divide-y divide-border" data-rate-list="">
            {toRate.map((line) => (
              <li key={line.productId} className="flex flex-wrap items-center gap-3 py-3" data-rate-row={line.productId}>
                {line.image ? <img src={line.image} alt="" className="h-12 w-12 shrink-0 rounded-md border border-border object-cover" loading="lazy" /> : null}
                <div className="min-w-0 flex-1">
                  {onShop.has(line.productId)
                    ? <Link to="/product/$id" params={{ id: line.productId }} className="font-semibold break-words text-navy hover:text-gold">{line.name}</Link>
                    : <p className="font-semibold break-words text-navy">{line.name}</p>}
                  <p className="text-xs text-slate">Order {line.orderNo}</p>
                  {line.review && (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      <Stars value={line.review.rating} />
                      <span className={line.review.status === "Published" ? "text-emerald-700" : line.review.status === "Rejected" ? "text-danger" : "text-amber-800"}>
                        {line.review.status === "Published" ? "On the shop" : line.review.status === "Rejected" ? "Not published" : "Waiting for check"}
                      </span>
                    </p>
                  )}
                </div>
                <Button size="sm" variant={line.review ? "outline" : "default"} onClick={() => setEditing({ productId: line.productId, productName: line.name, review: line.review })}>
                  <PenLine className="mr-1.5 h-4 w-4" aria-hidden /> {line.review ? "Change" : "Rate"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="my-reviews" title="My Reviews" className="mt-6">
        {fiveStarOnly && <FilterNote label="5-Star Reviews" onClear={() => setFiveStarOnly(false)} />}
        {shown.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate">{mine.length === 0 ? "You haven’t rated any products yet." : "No reviews match your filters."}</p>
        ) : (
          <div className="space-y-3">
            {shown.map((r) => (
              <div key={r.id} className="rounded-lg border border-border p-4" data-my-review-row={r.productId}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {onShop.has(r.productId) ? (
                    <Link to="/product/$id" params={{ id: r.productId }} className="font-semibold text-navy hover:text-gold">
                      {r.product}
                    </Link>
                  ) : (
                    <p className="font-semibold text-navy">{r.product}</p>
                  )}
                  <div className="flex items-center gap-3">
                    <Stars value={r.rating} />
                    <StatusBadge status={r.status} />
                  </div>
                </div>
                {r.body ? (
                  <>
                    <p className="mt-2 text-sm font-medium text-charcoal">{r.title}</p>
                    <p className="mt-1 text-sm whitespace-pre-line text-slate">{r.body}</p>
                  </>
                ) : (
                  <p className="mt-2 text-sm text-slate">Stars only, no written review.</p>
                )}
                {r.reply && (
                  <div className="mt-2 rounded-md border-l-4 border-gold bg-ivory p-2 text-sm">
                    <p className="text-xs font-bold text-gold uppercase">Reply from Grain Bazar</p>
                    <p className="text-charcoal">{r.reply}</p>
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing({ productId: r.productId, productName: r.product, review: r })}>
                    <PenLine className="mr-1.5 h-4 w-4" aria-hidden /> Change
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="outline" size="sm" className="text-danger">Delete</Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete your rating?</AlertDialogTitle>
                        <AlertDialogDescription>{`Your rating of ${r.product} leaves the shop and the product's stars. You can rate it again later.`}</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep it</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { void deleteOwnReview(r.id).then((ok) => { if (ok) toast.success("Rating deleted"); }); }}>Delete</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
      {editing && (
        <ReviewDialog
          open
          onOpenChange={(open) => { if (!open) setEditing(null); }}
          productId={editing.productId}
          productName={editing.productName}
          mine={editing.review}
        />
      )}
    </PanelLayout>
  );
}
