// Ratings and reviews on the shop, as the big e-commerce sites show them (client, 15 Dec 2026): a coloured star badge,
// "12 ratings & 5 reviews", the 5→1 star breakdown, reviews by certified buyers with head office's reply, and a
// Rate & review form for customers who bought and received the product. All figures come from published reviews.
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BadgeCheck, PenLine, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useApp, type Review } from "@/lib/store";
import { useProductReviews } from "@/hooks/use-product-reviews";
import {
  NO_RATINGS, RATING_TONE_CLASSES, RATING_WORDS, REVIEW_SORTS, ratingCountText, ratingTone, reviewDate, sortReviews, starShare,
  type ReviewSort,
} from "@/lib/ratings";

/** "4.3 ★" on a green (3+), amber (2+) or red badge. */
export function RatingPill({ average, className, large = false }: { average: number; className?: string; large?: boolean }) {
  return (
    <span
      data-rating-pill={average.toFixed(1)}
      className={cn(
        "inline-flex items-center gap-1 rounded-md font-bold leading-none",
        large ? "px-2.5 py-1.5 text-lg" : "px-1.5 py-1 text-xs",
        RATING_TONE_CLASSES[ratingTone(average)].badge,
        className,
      )}
    >
      {Number.isInteger(average) ? average : average.toFixed(1)}
      <Star className={cn("fill-current", large ? "h-4 w-4" : "h-3 w-3")} aria-hidden />
    </span>
  );
}

/** Five stars, filled up to `value`. */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-label={`${value} out of 5 stars`} role="img">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} aria-hidden className={cn("h-4 w-4", n <= value ? "fill-gold text-gold" : "text-slate/30")} />
      ))}
    </span>
  );
}

/** 1-5 stars to tap, with the word for the stars chosen. */
export function StarPicker({ value, onChange }: { value: number; onChange: (stars: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div>
      <div role="radiogroup" aria-label="Your rating" className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${n} star${n === 1 ? "" : "s"}: ${RATING_WORDS[n]}`}
            data-star-pick={n}
            onMouseEnter={() => setHover(n)}
            onClick={() => onChange(n)}
            className="rounded-md p-1 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-gold"
          >
            <Star className={cn("h-8 w-8", n <= shown ? (shown >= 3 ? "fill-emerald-600 text-emerald-600" : shown === 2 ? "fill-amber-500 text-amber-500" : "fill-red-600 text-red-600") : "text-slate/30")} aria-hidden />
          </button>
        ))}
      </div>
      <p className={cn("mt-1 h-5 text-sm font-semibold", shown >= 3 ? "text-emerald-700" : shown === 2 ? "text-amber-700" : "text-red-700")}>
        {shown ? RATING_WORDS[shown] : ""}
      </p>
    </div>
  );
}

const STATUS_NOTE: Record<string, string> = {
  Published: "Shown on the shop.",
  Pending: "Waiting for Grain Bazar to check your review. It shows on the shop once checked.",
  Rejected: "Not shown on the shop. Change it to send it again.",
};

/** The signed-in customer's review of a product, and whether they may rate it (bought and received). */
export function useMyReview(productId: string): { mine: Review | null; canRate: boolean; signedIn: boolean } {
  const { user, reviews, orders } = useApp();
  return useMemo(() => {
    if (!user || user.role !== "customer") return { mine: null, canRate: false, signedIn: Boolean(user) };
    const mine = reviews.find((review) => review.productId === productId && review.customerId === (user.id ?? "")) ?? null;
    const canRate = orders.some((order) => order.status === "Delivered"
      && (order.customerId === user.id || (!!user.email && order.email === user.email))
      && order.items.some((item) => item.product.id === productId));
    return { mine, canRate, signedIn: true };
  }, [user, reviews, orders, productId]);
}

/** Rate & review: stars (needed), a title and a review (both optional). */
export function ReviewDialog({ open, onOpenChange, productId, productName, mine, initialRating = 0 }: {
  open: boolean; onOpenChange: (open: boolean) => void; productId: string; productName: string; mine: Review | null; initialRating?: number;
}) {
  const { saveReview } = useApp();
  const [rating, setRating] = useState(initialRating || mine?.rating || 0);
  const [title, setTitle] = useState(mine?.body ? mine.title : "");
  const [body, setBody] = useState(mine?.body ?? "");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!rating) { toast.error("Choose 1 to 5 stars"); return; }
    setSaving(true);
    const result = await saveReview({ productId, rating, title, body });
    setSaving(false);
    if (!result.ok) { toast.error("Could not save your rating", { description: result.error }); return; }
    toast.success(result.status === "Published" ? "Thank you! Your rating is on the shop." : "Thank you! Your review shows once Grain Bazar checks it.");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-review-dialog="">
        <DialogHeader>
          <DialogTitle>{mine ? "Change your rating" : "Rate this product"}</DialogTitle>
          <DialogDescription className="break-words">{productName}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <StarPicker value={rating} onChange={setRating} />
          <div>
            <label htmlFor="review-title" className="mb-1 block text-sm font-semibold text-navy">Title <span className="font-normal text-slate">(optional)</span></label>
            <Input id="review-title" value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Clean grain, good packing" />
          </div>
          <div>
            <label htmlFor="review-body" className="mb-1 block text-sm font-semibold text-navy">Your review <span className="font-normal text-slate">(optional)</span></label>
            <Textarea id="review-body" value={body} maxLength={2000} rows={4} onChange={(event) => setBody(event.target.value)} placeholder="What did you like or not like? Quality, packing, weight, delivery…" />
            <p className="mt-1 text-right text-xs text-slate">{body.length}/2000</p>
          </div>
          <p className="rounded-md bg-ivory p-3 text-xs text-charcoal">
            Stars alone show on the shop at once. A written review shows after Grain Bazar checks it. Your first name, initial
            and town are shown with it; never your phone or email.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} disabled={saving || !rating} data-review-submit="">{saving ? "Saving…" : "Submit"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Rate product" (or "Change your rating") for a customer who bought and received it; nothing for others. */
export function RateProductButton({ productId, productName, className, size = "sm" }: { productId: string; productName: string; className?: string; size?: "sm" | "default" }) {
  const { mine, canRate } = useMyReview(productId);
  const [open, setOpen] = useState(false);
  if (!canRate && !mine) return null;
  return (
    <>
      <Button size={size} variant={mine ? "outline" : "default"} className={className} onClick={() => setOpen(true)} data-rate-product={productId}>
        <PenLine className="mr-1.5 h-4 w-4" aria-hidden /> {mine ? "Change your rating" : "Rate product"}
      </Button>
      {open && <ReviewDialog open={open} onOpenChange={setOpen} productId={productId} productName={productName} mine={mine} />}
    </>
  );
}

/** The customer's own rating of a product and what happened to it. */
export function MyReviewNote({ review, className }: { review: Review; className?: string }) {
  return (
    <div data-my-review={review.status} className={cn("rounded-lg border border-border bg-ivory/60 p-3 text-sm", className)}>
      <p className="flex flex-wrap items-center gap-2 font-semibold text-navy">
        Your rating <Stars value={review.rating} />
      </p>
      <p className={cn("mt-1 text-xs", review.status === "Rejected" ? "text-danger" : review.status === "Pending" ? "text-amber-800" : "text-emerald-700")}>
        {STATUS_NOTE[review.status] ?? review.status}
      </p>
    </div>
  );
}

/** The product page's Ratings & Reviews: the breakdown, the reviews (sort, filter by stars) and Rate product. */
export function ProductReviewsSection({ productId, productName }: { productId: string; productName: string }) {
  const { ratingSummaries } = useApp();
  const summary = ratingSummaries.get(productId) ?? NO_RATINGS;
  const list = useProductReviews(productId);
  const { mine, canRate, signedIn } = useMyReview(productId);
  const [sort, setSort] = useState<ReviewSort>("recent");
  const [only, setOnly] = useState(0);
  const written = useMemo(() => sortReviews((list ?? []).filter((review) => review.body.trim()), sort), [list, sort]);
  const shown = only ? written.filter((review) => review.rating === only) : written;

  return (
    <section id="reviews" data-product-reviews="" className="scroll-mt-28 rounded-lg border border-border bg-card p-4 shadow-card sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-navy sm:text-xl">Ratings &amp; Reviews</h2>
        <RateProductButton productId={productId} productName={productName} />
      </div>

      {summary.ratings === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-border p-5 text-center" data-no-ratings="">
          <p className="font-semibold text-navy">No ratings yet</p>
          <p className="mt-1 text-sm text-slate">
            {canRate ? "You bought this: be the first to rate it." : "Only customers who bought and received this product can rate it."}
          </p>
        </div>
      ) : (
        <div className="mt-5 grid gap-6 md:grid-cols-[240px_minmax(0,1fr)]">
          <div data-rating-breakdown="">
            <div className="flex items-center gap-3">
              <span className="text-4xl font-extrabold text-navy">{summary.average.toFixed(1)}</span>
              <Star className="h-7 w-7 fill-gold text-gold" aria-hidden />
            </div>
            <p className="mt-1 text-sm text-slate" data-rating-count="">{ratingCountText(summary)}</p>
            <ul className="mt-4 space-y-1.5">
              {[5, 4, 3, 2, 1].map((n) => (
                <li key={n}>
                  <button
                    type="button"
                    onClick={() => setOnly(only === n ? 0 : n)}
                    aria-pressed={only === n}
                    data-star-bar={n}
                    className={cn("grid w-full grid-cols-[2.25rem_minmax(0,1fr)_2.5rem] items-center gap-2 rounded px-1 text-sm", only === n && "bg-ivory")}
                  >
                    <span className="flex items-center gap-0.5 font-semibold text-charcoal">{n}<Star className="h-3 w-3 fill-charcoal" aria-hidden /></span>
                    <span className="h-2 overflow-hidden rounded-full bg-muted">
                      <span className={cn("block h-full rounded-full", n >= 3 ? "bg-emerald-600" : n === 2 ? "bg-amber-500" : "bg-red-600")} style={{ width: `${starShare(summary, n)}%` }} />
                    </span>
                    <span className="text-right text-slate">{(summary.stars[5 - n] ?? 0).toLocaleString("en-IN")}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <p className="text-sm font-semibold text-navy">
                {only ? `${shown.length} ${shown.length === 1 ? "review" : "reviews"} with ${only} ★` : `${written.length} ${written.length === 1 ? "review" : "reviews"}`}
                {only > 0 && <button type="button" onClick={() => setOnly(0)} className="ml-2 text-xs font-semibold text-gold underline">Show all</button>}
              </p>
              <label className="flex items-center gap-2 text-sm text-slate">
                Sort
                <select value={sort} onChange={(event) => setSort(event.target.value as ReviewSort)} className="h-9 rounded-md border border-border bg-white px-2 text-sm text-navy" data-review-sort="">
                  {REVIEW_SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
            </div>
            {list === null ? (
              <p className="py-6 text-sm text-slate">Loading reviews…</p>
            ) : shown.length === 0 ? (
              <p className="py-6 text-sm text-slate">{written.length ? "No reviews with these stars." : "Buyers have rated this product but no one has written a review yet."}</p>
            ) : (
              <ul className="divide-y divide-border">
                {shown.map((review) => (
                  <li key={review.id} className="py-4" data-review={review.id}>
                    <div className="flex items-start gap-2">
                      <RatingPill average={review.rating} className="mt-0.5 shrink-0" />
                      <p className="font-semibold break-words text-navy">{review.title || RATING_WORDS[review.rating]}</p>
                    </div>
                    <p className="mt-2 text-sm break-words whitespace-pre-line text-charcoal">{review.body}</p>
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate">
                      <span className="font-semibold text-charcoal">{review.name}{review.city ? `, ${review.city}` : ""}</span>
                      <span className="inline-flex items-center gap-1 text-emerald-700"><BadgeCheck className="h-3.5 w-3.5" aria-hidden /> Certified buyer</span>
                      {review.at && <span>· {reviewDate(review.at)}</span>}
                    </p>
                    {review.reply && (
                      <div className="mt-3 rounded-md border-l-4 border-gold bg-ivory p-3 text-sm" data-review-reply="">
                        <p className="text-xs font-bold tracking-wide text-gold uppercase">Reply from Grain Bazar</p>
                        <p className="mt-1 break-words whitespace-pre-line text-charcoal">{review.reply}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {mine && <MyReviewNote review={mine} className="mt-4" />}
      {!signedIn && (
        <p className="mt-4 text-xs text-slate">
          Bought this? <Link to="/login" className="font-semibold text-navy underline">Log in</Link> to rate it.
        </p>
      )}
    </section>
  );
}

/** Under a line of a handed-over order: the customer's stars for it, or five stars to tap and rate it. */
export function ItemRateLine({ productId, productName }: { productId: string; productName: string }) {
  const { mine, canRate } = useMyReview(productId);
  const [open, setOpen] = useState(0);
  if (!mine && !canRate) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs" data-item-rate={productId}>
      {mine ? (
        <>
          <Stars value={mine.rating} />
          <span className={mine.status === "Published" ? "text-emerald-700" : mine.status === "Rejected" ? "text-danger" : "text-amber-800"}>
            {mine.status === "Published" ? "Your rating is on the shop" : mine.status === "Rejected" ? "Not published" : "Waiting for check"}
          </span>
          <button type="button" onClick={() => setOpen(mine.rating)} className="font-semibold text-navy underline">Change</button>
        </>
      ) : (
        <>
          <span className="font-semibold text-navy">Rate this product</span>
          <span className="inline-flex">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-label={`Rate ${n} star${n === 1 ? "" : "s"}`} data-item-star={n} onClick={() => setOpen(n)} className="p-0.5">
                <Star className="h-4 w-4 text-slate/40 hover:fill-gold hover:text-gold" aria-hidden />
              </button>
            ))}
          </span>
        </>
      )}
      {open > 0 && <ReviewDialog open onOpenChange={(next) => { if (!next) setOpen(0); }} productId={productId} productName={productName} mine={mine} initialRating={open} />}
    </div>
  );
}
