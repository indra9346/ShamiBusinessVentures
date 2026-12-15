-- Ratings and reviews from real buyers only (client, 15 Dec 2026: "ratings and reviews working accurately and visible
-- to store front … with accurate representation … like Flipkart and all the big e-commerce platforms").
--
-- Before this: no screen let a customer write a review (0 reviews on the live site), and product cards could show the
-- made-up stars saved in old product data. Now:
--   * a customer rates a product they bought and received (an order Handed over / Delivered that holds it): 1-5 stars,
--     with an optional title and review. One rating per customer per product; saving again changes it.
--   * stars alone count at once (a real buyer, nothing to read); a written review waits for head office to check it
--     (Admin > Reviews) before it shows; a rejected one is checked again when changed.
--   * the shop shows each review with the buyer's first name and initial and their town ("Ravi K., Challakere"),
--     never their phone, email or account.
-- Product stars on the shop are worked out on the website from the published rows alone (see src/lib/ratings.ts).
-- Only adds columns and functions; rewrites customer_delete_own_review (a customer may now delete their own review
-- in any state). Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Stars alone are allowed: title and review may be empty (the old checks asked for both).
ALTER TABLE public.product_reviews DROP CONSTRAINT IF EXISTS product_reviews_title_check;
ALTER TABLE public.product_reviews DROP CONSTRAINT IF EXISTS product_reviews_body_check;
ALTER TABLE public.product_reviews ALTER COLUMN title SET DEFAULT '';
ALTER TABLE public.product_reviews ALTER COLUMN body SET DEFAULT '';
ALTER TABLE public.product_reviews DROP CONSTRAINT IF EXISTS product_reviews_title_length;
ALTER TABLE public.product_reviews ADD CONSTRAINT product_reviews_title_length CHECK (char_length(title) <= 100);
ALTER TABLE public.product_reviews DROP CONSTRAINT IF EXISTS product_reviews_body_length;
ALTER TABLE public.product_reviews ADD CONSTRAINT product_reviews_body_length CHECK (char_length(body) <= 2000);

ALTER TABLE public.product_reviews ADD COLUMN IF NOT EXISTS reviewer_name text NOT NULL DEFAULT '';
ALTER TABLE public.product_reviews ADD COLUMN IF NOT EXISTS reviewer_city text NOT NULL DEFAULT '';
ALTER TABLE public.product_reviews ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.product_reviews ADD COLUMN IF NOT EXISTS has_text boolean GENERATED ALWAYS AS (char_length(btrim(body)) > 0) STORED;

-- One rating per customer per product (live had no reviews when this was added).
CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_customer_product_key ON public.product_reviews (customer_id, product_id);
CREATE INDEX IF NOT EXISTS product_reviews_product_status_idx ON public.product_reviews (product_id, status);

-- Visitors who are not signed in read published reviews without the buyer's account or order.
REVOKE SELECT ON public.product_reviews FROM anon;
GRANT SELECT (id, product_id, rating, title, body, has_text, vendor_reply, reviewer_name, reviewer_city, status, created_at, updated_at)
  ON public.product_reviews TO anon;

CREATE OR REPLACE FUNCTION public.customer_save_review(_product_id text, _rating integer, _title text DEFAULT '', _body text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  bought record;
  existing public.product_reviews%ROWTYPE;
  person record;
  parts text[];
  who text;
  town text;
  clean_title text := left(regexp_replace(btrim(coalesce(_title, '')), '\s+', ' ', 'g'), 100);
  clean_body text := left(btrim(coalesce(_body, '')), 2000);
  next_status text;
  saved uuid;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'customer') THEN
    RAISE EXCEPTION 'Sign in to rate a product you bought';
  END IF;
  IF NOT private.customer_account_is_active() THEN
    RAISE EXCEPTION 'This account cannot rate products';
  END IF;
  IF _rating IS NULL OR _rating < 1 OR _rating > 5 THEN
    RAISE EXCEPTION 'Choose 1 to 5 stars';
  END IF;
  -- The latest order of theirs, handed over, that holds this product.
  SELECT o.id, o.shipping_address, oi.vendor_id INTO bought
    FROM public.orders o JOIN public.order_items oi ON oi.order_id = o.id
   WHERE o.user_id = me AND o.order_status = 'Delivered' AND oi.product_id = _product_id
   ORDER BY o.created_at DESC LIMIT 1;
  IF bought.id IS NULL THEN
    RAISE EXCEPTION 'Only customers who bought and received this product can rate it';
  END IF;

  -- A title alone is the review; a review without a title gets the stars' word as its title.
  IF clean_body = '' AND clean_title <> '' THEN clean_body := clean_title; clean_title := ''; END IF;
  IF clean_body <> '' AND clean_title = '' THEN
    clean_title := (ARRAY['Very bad', 'Bad', 'Good', 'Very good', 'Excellent'])[_rating];
  END IF;
  IF clean_body = '' THEN clean_title := ''; END IF;

  SELECT * INTO existing FROM public.product_reviews r WHERE r.customer_id = me AND r.product_id = _product_id;
  next_status := CASE
    WHEN existing.id IS NOT NULL AND existing.status = 'Rejected' THEN 'Pending'
    WHEN clean_body = '' THEN 'Published'
    WHEN existing.id IS NOT NULL AND existing.status = 'Published' AND existing.body = clean_body AND existing.title = clean_title THEN 'Published'
    ELSE 'Pending'
  END;

  SELECT p.full_name, p.business_city INTO person FROM public.profiles p WHERE p.id = me;
  parts := regexp_split_to_array(btrim(coalesce(person.full_name, '')), '\s+');
  who := CASE
    WHEN coalesce(parts[1], '') = '' THEN 'Grain Bazar customer'
    WHEN array_length(parts, 1) > 1 THEN initcap(parts[1]) || ' ' || upper(left(parts[array_length(parts, 1)], 1)) || '.'
    ELSE initcap(parts[1])
  END;
  town := initcap(left(btrim(coalesce(NULLIF(btrim(bought.shipping_address->>'city'), ''), person.business_city, '')), 60));

  INSERT INTO public.product_reviews AS r (order_id, product_id, customer_id, vendor_id, rating, title, body, status, reviewer_name, reviewer_city, updated_at)
  VALUES (bought.id, _product_id, me, coalesce(bought.vendor_id, ''), _rating, clean_title, clean_body, next_status, left(who, 60), town, now())
  ON CONFLICT (customer_id, product_id) DO UPDATE SET
    order_id = EXCLUDED.order_id, vendor_id = EXCLUDED.vendor_id, rating = EXCLUDED.rating, title = EXCLUDED.title,
    body = EXCLUDED.body, status = EXCLUDED.status, reviewer_name = EXCLUDED.reviewer_name,
    reviewer_city = EXCLUDED.reviewer_city, updated_at = now()
  RETURNING r.id INTO saved;
  RETURN jsonb_build_object('id', saved, 'status', next_status);
END
$function$;
REVOKE ALL ON FUNCTION public.customer_save_review(text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_save_review(text, integer, text, text) TO authenticated;

-- A customer may delete their own review, whatever its state (it leaves the product's stars at once).
CREATE OR REPLACE FUNCTION public.customer_delete_own_review(_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'customer') THEN RAISE EXCEPTION 'Customer sign-in is required'; END IF;
  DELETE FROM public.product_reviews WHERE id = _id AND customer_id = auth.uid();
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END; $function$;

-- Head office answers a review on the shop ("Reply from Grain Bazar"); an empty reply removes it.
CREATE OR REPLACE FUNCTION public.admin_reply_to_review(_id uuid, _reply text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only head office can reply as Grain Bazar'; END IF;
  IF length(coalesce(_reply, '')) > 3000 THEN RAISE EXCEPTION 'Enter a reply under 3000 characters'; END IF;
  UPDATE public.product_reviews SET vendor_reply = NULLIF(btrim(coalesce(_reply, '')), '') WHERE id = _id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed > 0;
END; $function$;
REVOKE ALL ON FUNCTION public.admin_reply_to_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reply_to_review(uuid, text) TO authenticated;

COMMIT;
