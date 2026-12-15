-- Low-stock alert when stock REACHES the level the admin set (client, 15 Dec 2026: "when the stock reaching the
-- low-alert value set for that product by admin"). Was: below the level. The bell now gets "Low stock alert" when a
-- product's free stock falls to or below its level (minimumStock; products without a level are not alerted here, out of
-- stock still is). The admin panel also says it aloud every few minutes until an admin stops it (settings keys
-- low_stock_alerts and low_stock_silenced, admin-only rows of public.settings; nothing new in the database).
CREATE OR REPLACE FUNCTION public.notify_low_stock_participants()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  new_stock numeric := COALESCE(NULLIF(NEW.payload->>'stock', '')::numeric, 0);
  new_reorder numeric := COALESCE(NULLIF(NEW.payload->>'minimumStock', '')::numeric, 30);
  old_stock numeric := 0;
  old_reorder numeric := 30;
  alert_title text;
  alert_message text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    old_stock := COALESCE(NULLIF(OLD.payload->>'stock', '')::numeric, 0);
    old_reorder := COALESCE(NULLIF(OLD.payload->>'minimumStock', '')::numeric, 30);
    IF new_stock IS NOT DISTINCT FROM old_stock AND new_reorder IS NOT DISTINCT FROM old_reorder THEN
      RETURN NEW;
    END IF;
  END IF;

  IF new_stock <= 0 AND (TG_OP = 'INSERT' OR old_stock > 0) THEN
    alert_title := 'Product out of stock';
    alert_message := format('%s is out of stock.', COALESCE(NEW.payload->>'name', NEW.id));
  ELSIF new_reorder > 0 AND new_stock <= new_reorder AND (TG_OP = 'INSERT' OR old_stock > old_reorder) THEN
    alert_title := 'Low stock alert';
    alert_message := format('%s has %s free to sell, at or below its alert level of %s. Booked orders are already taken off.',
      COALESCE(NEW.payload->>'name', NEW.id), new_stock, new_reorder);
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (recipient_id, recipient_role, recipient_vendor_id, title, message, status)
  SELECT ur.user_id, 'admin', NULL, alert_title, alert_message, 'warning'
  FROM public.user_roles ur WHERE ur.role = 'admin' AND ur.user_id IS DISTINCT FROM auth.uid();

  INSERT INTO public.notifications (recipient_id, recipient_role, recipient_vendor_id, title, message, status)
  SELECT ur.user_id, 'vendor', NEW.vendor_id, alert_title, alert_message, 'warning'
  FROM public.user_roles ur
  JOIN public.profiles p ON p.id = ur.user_id
  WHERE ur.role = 'vendor' AND p.vendor_id = NEW.vendor_id AND ur.user_id IS DISTINCT FROM auth.uid();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_low_stock_participants() FROM PUBLIC, anon, authenticated;
