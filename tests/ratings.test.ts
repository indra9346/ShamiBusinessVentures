// Ratings and reviews from real buyers only (client, 15 Dec 2026: "ratings and reviews working accurately and visible to
// store front … like Flipkart and all the big e-commerce platforms").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NO_RATINGS, cleanReviewText, ratableProducts, ratingCountText, ratingTone, reviewDate, reviewerLabel, sortReviews, starShare,
  statusAfterSave, summariesByProduct, summarise, withTrueRatings,
} from "../src/lib/ratings.ts";

test("summary: average to one decimal, counts of ratings and written reviews, the 5→1 breakdown", () => {
  const s = summarise([{ rating: 5, hasText: true }, { rating: 4, hasText: false }, { rating: 4, hasText: true }, { rating: 1 }, { rating: 9 }, { rating: 0 }]);
  assert.deepEqual(s, { average: 3.5, ratings: 4, reviews: 2, stars: [1, 2, 0, 0, 1] });
  assert.equal(summarise([{ rating: 5 }, { rating: 4 }, { rating: 4 }]).average, 4.3);
  assert.equal(summarise([{ rating: 4 }, { rating: 5 }]).average, 4.5, "halves round up");
  assert.deepEqual(summarise([]), NO_RATINGS);
  assert.equal(starShare(s, 4), 50);
  assert.equal(starShare(s, 2), 0);
  assert.equal(starShare(NO_RATINGS, 5), 0);
});

test("the shop's stars replace whatever old product records say; nobody rated = no stars", () => {
  const products = [
    { id: "RICE", rating: 4.9, reviews: 60, name: "Steam rice" }, // made-up in old data, no review behind it
    { id: "SUGAR", rating: 0, reviews: 0, name: "Sugar" },
    { id: "OIL", rating: 4.5, reviews: 2, name: "Oil" },
  ];
  const map = summariesByProduct([
    { productId: "SUGAR", rating: 5, hasText: false }, { productId: "SUGAR", rating: 3, hasText: true },
    { productId: "OIL", rating: 5, hasText: true }, { productId: "OIL", rating: 4, hasText: false },
  ]);
  const shown = withTrueRatings(products, map);
  assert.deepEqual(shown.map((p) => [p.id, p.rating, p.reviews]), [["RICE", 0, 0], ["SUGAR", 4, 2], ["OIL", 4.5, 2]]);
  assert.equal(shown[2], products[2], "unchanged products are kept as they are");
  const same = withTrueRatings([products[2]!], map);
  assert.equal(same[0], products[2]);
});

test("words and colours as the big shops show them", () => {
  assert.equal(ratingCountText({ ratings: 12, reviews: 5 }), "12 ratings & 5 reviews");
  assert.equal(ratingCountText({ ratings: 1, reviews: 1 }), "1 rating & 1 review");
  assert.equal(ratingCountText({ ratings: 3, reviews: 0 }), "3 ratings");
  assert.equal(ratingCountText({ ratings: 1500, reviews: 0 }), "1,500 ratings");
  assert.equal(ratingCountText({ ratings: 0, reviews: 0 }), "No ratings yet");
  assert.equal(ratingTone(4.3), "good");
  assert.equal(ratingTone(3), "good");
  assert.equal(ratingTone(2.4), "fair");
  assert.equal(ratingTone(1.9), "poor");
  assert.equal(reviewDate("2026-12-15T20:00:00Z"), "16 Dec 2026", "India's day");
});

test("a buyer is shown by first name and initial only", () => {
  assert.equal(reviewerLabel("ravi kumar"), "Ravi K.");
  assert.equal(reviewerLabel("  K S Indra Kumar "), "K K.");
  assert.equal(reviewerLabel("Sandesh"), "Sandesh");
  assert.equal(reviewerLabel(""), "Grain Bazar customer");
  assert.equal(reviewerLabel(null), "Grain Bazar customer");
});

test("saving: stars alone count at once; a written review waits for head office; a rejected one is checked again", () => {
  assert.deepEqual(cleanReviewText(5, "", ""), { title: "", body: "" });
  assert.deepEqual(cleanReviewText(4, "Good rice", ""), { title: "Very good", body: "Good rice" }, "a title alone is the review");
  assert.deepEqual(cleanReviewText(4, "", "Clean grain"), { title: "Very good", body: "Clean grain" }, "stars' word as title");
  assert.deepEqual(cleanReviewText(2, "  Late   lorry ", " Bags torn "), { title: "Late lorry", body: "Bags torn" });
  assert.equal(statusAfterSave({ rating: 5, title: "", body: "" }), "Published");
  assert.equal(statusAfterSave({ rating: 5, title: "", body: "Nice" }), "Pending");
  const published = { status: "Published", title: "Excellent", body: "Nice" };
  assert.equal(statusAfterSave({ rating: 4, title: "Excellent", body: "Nice" }, published), "Published", "only the stars changed");
  assert.equal(statusAfterSave({ rating: 4, title: "Excellent", body: "Nice rice" }, published), "Pending", "new words are checked");
  assert.equal(statusAfterSave({ rating: 4, title: "", body: "" }, { status: "Rejected", title: "x", body: "y" }), "Pending");
});

test("sort: most recent, positive first, negative first", () => {
  const list = [
    { id: "a", rating: 3, at: "2026-12-10T00:00:00Z" },
    { id: "b", rating: 5, at: "2026-12-12T00:00:00Z" },
    { id: "c", rating: 1, at: "2026-12-14T00:00:00Z" },
    { id: "d", rating: 5, at: "2026-12-15T00:00:00Z" },
  ];
  assert.deepEqual(sortReviews(list, "recent").map((r) => r.id), ["d", "c", "b", "a"]);
  assert.deepEqual(sortReviews(list, "positive").map((r) => r.id), ["d", "b", "a", "c"]);
  assert.deepEqual(sortReviews(list, "negative").map((r) => r.id), ["c", "a", "d", "b"]);
});

test("what a customer may rate: products of handed-over orders, once, latest order first", () => {
  const item = (id: string) => ({ product: { id, name: id.toLowerCase(), image: "" } });
  const orders = [
    { id: "ORD-1", status: "Delivered", createdAt: "2026-12-01", items: [item("RICE"), item("OIL")] },
    { id: "ORD-2", status: "Delivered", createdAt: "2026-12-10", items: [item("RICE")] },
    { id: "ORD-3", status: "Accepted", createdAt: "2026-12-12", items: [item("SUGAR")] },
  ];
  const rows = ratableProducts(orders, [{ productId: "OIL", rating: 4 }]);
  assert.deepEqual(rows.map((r) => [r.productId, r.orderNo, r.review?.rating ?? null]), [["RICE", "ORD-2", null], ["OIL", "ORD-1", 4]]);
});

test("migration: buyers only, one per product, stars alone allowed, names short, visitors see no account", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261215150000_accurate_reviews.sql", import.meta.url), "utf8");
  assert.match(sql, /^BEGIN;/m);
  assert.match(sql, /COMMIT;\s*$/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS product_reviews_title_check/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS product_reviews_body_check/);
  assert.match(sql, /has_text boolean GENERATED ALWAYS AS \(char_length\(btrim\(body\)\) > 0\) STORED/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_customer_product_key ON public\.product_reviews \(customer_id, product_id\)/);
  assert.match(sql, /o\.user_id = me AND o\.order_status = 'Delivered' AND oi\.product_id = _product_id/);
  assert.match(sql, /WHEN clean_body = '' THEN 'Published'/);
  assert.match(sql, /existing\.status = 'Rejected' THEN 'Pending'/);
  assert.match(sql, /ON CONFLICT \(customer_id, product_id\) DO UPDATE/);
  assert.match(sql, /REVOKE SELECT ON public\.product_reviews FROM anon;/);
  assert.doesNotMatch(sql.match(/GRANT SELECT \(([^)]*)\)/)![1]!, /customer_id|order_id/);
  for (const fn of ["customer_save_review(text, integer, text, text)", "admin_reply_to_review(uuid, text)"]) {
    assert.ok(sql.includes(`REVOKE ALL ON FUNCTION public.${fn} FROM PUBLIC, anon;`), fn);
    assert.ok(sql.includes(`GRANT EXECUTE ON FUNCTION public.${fn} TO authenticated;`), fn);
  }
  assert.match(sql, /NOT public\.has_role\(auth\.uid\(\), 'admin'\) THEN RAISE EXCEPTION 'Only head office can reply as Grain Bazar'/);
  assert.ok(!sql.includes("\r\n"), "LF like the other migrations");
});

test("pages use the true stars and the review screens", () => {
  const store = readFileSync(new URL("../src/lib/store.tsx", import.meta.url), "utf8");
  assert.match(store, /const products = withTrueRatings\(viewProducts, ratingSummaries\);/);
  assert.match(store, /supabase\.rpc\("customer_save_review"/);
  const product = readFileSync(new URL("../src/routes/product.$id.tsx", import.meta.url), "utf8");
  assert.match(product, /<ProductReviewsSection productId=\{product\.id\} productName=\{product\.name\} \/>/);
  assert.doesNotMatch(product, /\{product\.reviews\} reviews/);
  const card = readFileSync(new URL("../src/components/site/ProductCard.tsx", import.meta.url), "utf8");
  assert.match(card, /RATING_TONE_CLASSES\[ratingTone\(average\)\]/);
  const order = readFileSync(new URL("../src/routes/account.orders.$id.tsx", import.meta.url), "utf8");
  assert.match(order, /order\.status === "Delivered" && <ItemRateLine/);
  const mine = readFileSync(new URL("../src/routes/account.reviews.tsx", import.meta.url), "utf8");
  assert.match(mine, /Rate what you bought/);
  const snapshot = readFileSync(new URL("../src/lib/storefront-snapshot.functions.ts", import.meta.url), "utf8");
  assert.match(snapshot, /product_reviews\?select=product_id,rating,has_text&status=eq\.Published/);
});
