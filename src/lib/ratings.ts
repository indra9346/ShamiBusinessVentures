// Ratings and reviews from real buyers only (client, 15 Dec 2026: "ratings and reviews working accurately and visible
// to store front … with accurate representation … like Flipkart and all the big e-commerce platforms").
//
// Every star on the shop is worked out here from the published reviews alone: product cards, the product page, the
// shop's rating filter and sort, search and admin's product list. Old product data carried made-up stars (4.9 from
// "60 reviews" with no review behind them); those are never shown. A product nobody has rated shows no stars.

/** Flipkart's words for 1-5 stars. */
export const RATING_WORDS = ["", "Very bad", "Bad", "Good", "Very good", "Excellent"] as const;

/** One published rating: its stars, and whether the buyer also wrote a review. */
export type RatingRow = { productId: string; rating: number; hasText: boolean };

export type RatingSummary = {
  /** Average stars to one decimal (4.3); 0 when nobody rated. */
  average: number;
  /** Everyone who rated (stars alone or with a review). */
  ratings: number;
  /** Those who also wrote a review. */
  reviews: number;
  /** How many gave 5, 4, 3, 2 and 1 stars, in that order. */
  stars: [number, number, number, number, number];
};

export const NO_RATINGS: RatingSummary = { average: 0, ratings: 0, reviews: 0, stars: [0, 0, 0, 0, 0] };

const validStars = (rating: unknown) => {
  const n = Number(rating);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 0;
};

/** Average (one decimal, halves up), counts and the 5→1 breakdown of a product's published ratings. */
export function summarise(rows: { rating: number; hasText?: boolean }[]): RatingSummary {
  const stars: RatingSummary["stars"] = [0, 0, 0, 0, 0];
  let total = 0;
  let ratings = 0;
  let reviews = 0;
  for (const row of rows) {
    const n = validStars(row.rating);
    if (!n) continue;
    stars[5 - n] = (stars[5 - n] ?? 0) + 1;
    total += n;
    ratings += 1;
    if (row.hasText) reviews += 1;
  }
  if (!ratings) return { ...NO_RATINGS, stars: [0, 0, 0, 0, 0] };
  return { average: Math.round((total / ratings) * 10 + 1e-9) / 10, ratings, reviews, stars };
}

/** Each product's summary, from all published ratings. */
export function summariesByProduct(rows: RatingRow[]): Map<string, RatingSummary> {
  const byProduct = new Map<string, RatingRow[]>();
  for (const row of rows) {
    const list = byProduct.get(row.productId);
    if (list) list.push(row);
    else byProduct.set(row.productId, [row]);
  }
  return new Map([...byProduct].map(([id, list]) => [id, summarise(list)]));
}

/**
 * The products with their true stars: `rating` = the average of published ratings (0 when none), `reviews` = how many
 * rated. Whatever an old product record says is replaced. Products whose figures already match are kept as they are.
 */
export function withTrueRatings<T extends { id: string; rating: number; reviews: number }>(products: T[], summaries: Map<string, RatingSummary>): T[] {
  let changed = false;
  const next = products.map((product) => {
    const summary = summaries.get(product.id) ?? NO_RATINGS;
    if (product.rating === summary.average && product.reviews === summary.ratings) return product;
    changed = true;
    return { ...product, rating: summary.average, reviews: summary.ratings };
  });
  return changed ? next : products;
}

/** Badge colour, as the big shops do: green from 3 stars, amber from 2, red below. */
export function ratingTone(average: number): "good" | "fair" | "poor" {
  return average >= 3 ? "good" : average >= 2 ? "fair" : "poor";
}

export const RATING_TONE_CLASSES: Record<ReturnType<typeof ratingTone>, { badge: string; bar: string }> = {
  good: { badge: "bg-emerald-600 text-white", bar: "bg-emerald-600" },
  fair: { badge: "bg-amber-500 text-white", bar: "bg-amber-500" },
  poor: { badge: "bg-red-600 text-white", bar: "bg-red-600" },
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/** "12 ratings & 5 reviews", "1 rating & 1 review", "3 ratings" (no review written), "No ratings yet". */
export function ratingCountText(summary: Pick<RatingSummary, "ratings" | "reviews">): string {
  if (!summary.ratings) return "No ratings yet";
  const ratings = plural(summary.ratings, "rating", "ratings");
  return summary.reviews ? `${ratings} & ${plural(summary.reviews, "review", "reviews")}` : ratings;
}

/** Share of ratings with this many stars, in whole percent (for the breakdown bars). */
export function starShare(summary: RatingSummary, stars: number): number {
  const n = validStars(stars);
  if (!n || !summary.ratings) return 0;
  return Math.round(((summary.stars[5 - n] ?? 0) / summary.ratings) * 100);
}

/** How a buyer is shown on the shop: first name and last initial ("Ravi K."), never more. */
export function reviewerLabel(fullName: string | null | undefined): string {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Grain Bazar customer";
  const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  return parts.length > 1 ? `${cap(parts[0]!)} ${parts[parts.length - 1]!.charAt(0).toUpperCase()}.` : cap(parts[0]!);
}

/** A saved rating's state, as the database decides it (customer_save_review): stars alone count at once. */
export function statusAfterSave(input: { rating: number; body: string; title: string }, before?: { status: string; body: string; title: string } | null): "Published" | "Pending" {
  const text = cleanReviewText(input.rating, input.title, input.body);
  if (before?.status === "Rejected") return "Pending";
  if (!text.body) return "Published";
  if (before?.status === "Published" && before.body === text.body && before.title === text.title) return "Published";
  return "Pending";
}

/** Title and review as saved: a title alone becomes the review; a review without a title gets the stars' word. */
export function cleanReviewText(rating: number, title: string, body: string): { title: string; body: string } {
  let cleanTitle = String(title ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  let cleanBody = String(body ?? "").trim().slice(0, 2000);
  if (!cleanBody && cleanTitle) { cleanBody = cleanTitle; cleanTitle = ""; }
  if (cleanBody && !cleanTitle) cleanTitle = RATING_WORDS[validStars(rating)] || "";
  if (!cleanBody) cleanTitle = "";
  return { title: cleanTitle, body: cleanBody };
}

export type ReviewSort = "recent" | "positive" | "negative";
export const REVIEW_SORTS: { value: ReviewSort; label: string }[] = [
  { value: "recent", label: "Most recent" },
  { value: "positive", label: "Positive first" },
  { value: "negative", label: "Negative first" },
];

/** Reviews in the chosen order; ties stay newest first. */
export function sortReviews<T extends { rating: number; at: string }>(list: T[], sort: ReviewSort): T[] {
  const newest = (a: T, b: T) => (b.at > a.at ? 1 : b.at < a.at ? -1 : 0);
  return [...list].sort((a, b) =>
    sort === "positive" ? b.rating - a.rating || newest(a, b) : sort === "negative" ? a.rating - b.rating || newest(a, b) : newest(a, b));
}

/** "15 Dec 2026" in India's time. */
export function reviewDate(iso: string): string {
  const when = new Date(iso);
  return Number.isNaN(when.getTime()) ? "" : when.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

/**
 * What a signed-in customer may rate: each product of their handed-over (Delivered) orders, once, with the latest
 * such order and their rating if they gave one.
 */
export function ratableProducts<O extends { id: string; status: string; createdAt?: string; date?: string; items: { product: { id: string; name: string; image?: string } }[] }, R extends { productId: string }>(
  orders: O[],
  myReviews: R[],
): { productId: string; name: string; image: string; orderNo: string; review: R | null }[] {
  const seen = new Map<string, { productId: string; name: string; image: string; orderNo: string; review: R | null }>();
  const latestFirst = [...orders].filter((order) => order.status === "Delivered")
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  for (const order of latestFirst) {
    for (const item of order.items) {
      const id = item.product.id;
      if (!id || seen.has(id)) continue;
      seen.set(id, { productId: id, name: item.product.name, image: item.product.image ?? "", orderNo: order.id, review: myReviews.find((review) => review.productId === id) ?? null });
    }
  }
  return [...seen.values()];
}
