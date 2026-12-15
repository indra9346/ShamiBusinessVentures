// A product's published reviews for its page (15 Dec 2026), readable by every visitor: stars, title, review, the
// buyer's first name and initial and town, the date, and head office's reply. Nothing else about the buyer is read.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { reviewerLabel } from "@/lib/ratings";
import { REVIEWS_CHANGED_EVENT, useApp } from "@/lib/store";

export type PublicReview = {
  id: string;
  rating: number;
  title: string;
  body: string;
  reply: string;
  name: string;
  city: string;
  /** Last saved, ISO. */
  at: string;
};

type Row = {
  id: string; rating: number; title: string | null; body: string | null; vendor_reply: string | null;
  reviewer_name?: string | null; reviewer_city?: string | null; created_at: string; updated_at?: string | null;
};

const fromRow = (row: Row): PublicReview => ({
  id: row.id,
  rating: Number(row.rating),
  title: row.title ?? "",
  body: row.body ?? "",
  reply: row.vendor_reply ?? "",
  name: row.reviewer_name || "Grain Bazar customer",
  city: row.reviewer_city ?? "",
  at: row.updated_at ?? row.created_at,
});

const isoOf = (date: string) => {
  const when = new Date(date);
  return Number.isNaN(when.getTime()) ? "" : when.toISOString();
};

/** Published reviews of one product, newest first; `null` while they load. */
export function useProductReviews(productId: string): PublicReview[] | null {
  const { reviews } = useApp();
  const [live, setLive] = useState<PublicReview[] | null>(null);

  useEffect(() => {
    if (STATIC_DATA_MODE || !productId) return;
    let active = true;
    const load = async () => {
      let result: { data: Row[] | null; error: unknown } = await supabase.from("product_reviews")
        .select("id, rating, title, body, vendor_reply, reviewer_name, reviewer_city, created_at, updated_at")
        .eq("product_id", productId).eq("status", "Published").order("updated_at", { ascending: false }).limit(300);
      // Before the 15 Dec migration: the columns that existed then.
      if (result.error) {
        result = await supabase.from("product_reviews").select("id, rating, title, body, vendor_reply, created_at")
          .eq("product_id", productId).eq("status", "Published").order("created_at", { ascending: false }).limit(300);
      }
      if (!active) return;
      setLive(result.error ? [] : (result.data ?? []).map(fromRow));
    };
    void load();
    window.addEventListener(REVIEWS_CHANGED_EVENT, load);
    return () => { active = false; window.removeEventListener(REVIEWS_CHANGED_EVENT, load); };
  }, [productId]);

  if (!STATIC_DATA_MODE) return live;
  return reviews
    .filter((review) => review.productId === productId && review.status === "Published")
    .map((review) => ({
      id: String(review.id),
      rating: review.rating,
      title: review.title,
      body: review.body,
      reply: review.reply ?? "",
      name: review.reviewerName || reviewerLabel(review.customer),
      city: review.reviewerCity ?? "",
      at: review.at ?? isoOf(review.date),
    }));
}
