-- Website accounts with one phone number share one Zoho contact (owner, 31 Dec 2026: "Fix shared numbers").
-- An account without an email reaches Zoho under an address made from its phone, so a second account with that phone
-- found the first one's contact, wrote its own details over it, and could not be linked. Now the second account is
-- linked as "shared": it uses the contact and never writes to it. Each contact still belongs to one account at most.

ALTER TABLE public.zoho_contact_links ADD COLUMN IF NOT EXISTS shared boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.zoho_contact_links.shared IS 'Uses a Zoho contact that belongs to another account with the same phone and buyer; only that account writes to it.';
ALTER TABLE public.zoho_contact_links DROP CONSTRAINT IF EXISTS zoho_contact_links_zoho_contact_id_contact_type_key;
CREATE UNIQUE INDEX IF NOT EXISTS zoho_contact_links_one_owner ON public.zoho_contact_links (zoho_contact_id, contact_type) WHERE NOT shared;

-- A data request for one account never shows or removes the other account's orders. Otherwise as on 3 Nov 2026.
CREATE OR REPLACE FUNCTION public.admin_export_customer_data(_customer_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor public.profiles%ROWTYPE := private.require_admin_actor();
  person public.profiles%ROWTYPE;
  order_ids uuid[];
  file jsonb;
  counts jsonb;
BEGIN
  SELECT * INTO person FROM public.profiles WHERE id = _customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Customer not found'; END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO order_ids FROM public.orders WHERE user_id = _customer_id;

  file := jsonb_build_object(
    'customer_id', _customer_id,
    'generated_at', now(),
    'generated_by', COALESCE(NULLIF(actor.full_name, ''), actor.email),
    'label', private.customer_data_label(person.full_name, person.phone, person.email),
    'account', (SELECT to_jsonb(a) FROM (
        SELECT email, phone, created_at, last_sign_in_at, email_confirmed_at, phone_confirmed_at, raw_user_meta_data AS details
        FROM auth.users WHERE id = _customer_id) a),
    'sign_in_methods', (SELECT COALESCE(jsonb_agg(to_jsonb(i)), '[]') FROM (
        SELECT provider, identity_data AS details FROM auth.identities WHERE user_id = _customer_id) i),
    'profile', to_jsonb(person) - 'commission_rate' - 'commission_override' - 'vendor_id',
    'roles', (SELECT COALESCE(jsonb_agg(to_jsonb(r) - 'id' - 'user_id'), '[]') FROM public.user_roles r WHERE r.user_id = _customer_id),
    'addresses', (SELECT COALESCE(jsonb_agg(to_jsonb(a) - 'user_id' ORDER BY a.created_at), '[]') FROM public.addresses a WHERE a.user_id = _customer_id),
    'settings', (SELECT COALESCE(jsonb_agg(to_jsonb(s) - 'user_id' ORDER BY s.key), '[]') FROM public.customer_settings s WHERE s.user_id = _customer_id),
    'orders', (SELECT COALESCE(jsonb_agg(to_jsonb(o) - 'user_id' - 'vendor_ids' - 'zoho_last_polled_at' - 'zoho_last_modified_at' ORDER BY o.created_at), '[]') FROM public.orders o WHERE o.user_id = _customer_id),
    'order_items', (SELECT COALESCE(jsonb_agg((to_jsonb(i) - 'vendor_id') || jsonb_build_object('order_no', o.order_no) ORDER BY o.created_at, i.created_at), '[]')
        FROM public.order_items i JOIN public.orders o ON o.id = i.order_id WHERE i.order_id = ANY (order_ids)),
    'order_tracking', (SELECT COALESCE(jsonb_agg(to_jsonb(t) || jsonb_build_object('order_no', o.order_no) ORDER BY t.created_at), '[]')
        FROM public.order_tracking t JOIN public.orders o ON o.id = t.order_id WHERE t.order_id = ANY (order_ids)),
    'invoices', (SELECT COALESCE(jsonb_agg(to_jsonb(v) - 'user_id' ORDER BY v.issued_at), '[]') FROM public.invoices v WHERE v.user_id = _customer_id OR v.order_id = ANY (order_ids)),
    'delivery_notes', private.customer_delivery_notes(order_ids),
    'zoho_invoices', (SELECT COALESCE(jsonb_agg(to_jsonb(z) ORDER BY z.order_no), '[]') FROM (
        SELECT order_no, invoice_number, status, total, balance, updated_at FROM public.zoho_order_invoices WHERE order_id = ANY (order_ids)) z),
    'payments', (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'user_id' || jsonb_build_object('order_no', o.order_no) ORDER BY p.created_at), '[]')
        FROM public.payments p LEFT JOIN public.orders o ON o.id = p.order_id WHERE p.user_id = _customer_id OR p.order_id = ANY (order_ids)),
    'payment_references', (SELECT COALESCE(jsonb_agg(to_jsonb(s) - 'user_id' - 'reviewed_by' ORDER BY s.submitted_at), '[]') FROM public.upi_payment_submissions s WHERE s.user_id = _customer_id OR s.order_id = ANY (order_ids)),
    'bank_receipts', (SELECT COALESCE(jsonb_agg(
          to_jsonb(c) - 'raw' - 'sender' - CASE WHEN c.status = 'matched' OR own.by_utr THEN ARRAY[]::text[] ELSE ARRAY['payer'] END
          ORDER BY c.received_at), '[]')
        FROM public.bank_credits c
        CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.upi_payment_submissions s WHERE s.order_id = ANY (order_ids) AND private.same_utr(s.utr, c.utr)) AS by_utr) own
        WHERE c.order_id = ANY (order_ids) OR own.by_utr),
    'reviews', (SELECT COALESCE(jsonb_agg((to_jsonb(r) - 'customer_id' - 'vendor_id') || jsonb_build_object('order_no', o.order_no,
          'product', (SELECT i.product_name FROM public.order_items i WHERE i.order_id = r.order_id AND i.product_id = r.product_id LIMIT 1)) ORDER BY r.created_at), '[]')
        FROM public.product_reviews r LEFT JOIN public.orders o ON o.id = r.order_id WHERE r.customer_id = _customer_id),
    'returns', (SELECT COALESCE(jsonb_agg((to_jsonb(r) - 'customer_id' - 'vendor_id') || jsonb_build_object('order_no', o.order_no) ORDER BY r.created_at), '[]')
        FROM public.return_requests r LEFT JOIN public.orders o ON o.id = r.order_id WHERE r.customer_id = _customer_id),
    'enquiries', (SELECT COALESCE(jsonb_agg(to_jsonb(e) || jsonb_build_object('matched_by', m.matched_by) ORDER BY e.created_at), '[]')
        FROM private.customer_enquiry_matches(_customer_id) m JOIN public.contact_enquiries e ON e.id = m.enquiry_id),
    'unproved_enquiries', private.customer_unproved_enquiries(_customer_id),
    'notifications', (SELECT COALESCE(jsonb_agg(to_jsonb(n) - 'recipient_id' - 'recipient_vendor_id' ORDER BY n.created_at), '[]') FROM public.notifications n WHERE n.recipient_id = _customer_id),
    'policy_acceptance', (SELECT COALESCE(jsonb_agg(to_jsonb(p) - 'user_id' ORDER BY p.accepted_at), '[]') FROM public.policy_acceptance p WHERE p.user_id = _customer_id),
    'admin_notes', (SELECT COALESCE(jsonb_agg(to_jsonb(c) - 'author_id' ORDER BY c.created_at), '[]') FROM public.crm_notes c WHERE c.subject_type = 'customer' AND c.subject_id = _customer_id::text),
    'seller_applications', (SELECT COALESCE(jsonb_agg(to_jsonb(v) - 'applicant_id' - 'reviewed_by' ORDER BY v.created_at), '[]') FROM public.vendor_applications v WHERE v.applicant_id = _customer_id),
    'seller_documents', (SELECT COALESCE(jsonb_agg(to_jsonb(d) - 'user_id' - 'reviewed_by' ORDER BY d.created_at), '[]') FROM public.vendor_kyc_documents d WHERE d.user_id = _customer_id),
    'zoho_contacts', (SELECT COALESCE(jsonb_agg(to_jsonb(z)), '[]') FROM (SELECT contact_type, zoho_contact_id FROM public.zoho_contact_links WHERE user_id = _customer_id) z),
    -- The site's own copy of Zoho's sales orders: this customer's, by order or by Zoho contact. Only what
    -- concerns them: Zoho's record also holds staff and partner names and internal notes.
    'zoho_sales_orders', (SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'salesorder_number', m.payload->'salesorder_number', 'reference_number', m.payload->'reference_number', 'date', m.payload->'date',
          'status', COALESCE(m.payload->'order_status', m.payload->'status'), 'customer_name', m.payload->'customer_name', 'total', m.payload->'total',
          'billing_address', m.payload->'billing_address', 'shipping_address', m.payload->'shipping_address')) ORDER BY m.external_id), '[]') FROM public.zoho_commerce_sync_data m
        WHERE m.resource = 'sales_orders' AND (
          m.external_id IN (SELECT zoho_salesorder_id FROM public.orders WHERE user_id = _customer_id AND zoho_salesorder_id IS NOT NULL)
          OR (m.payload->>'customer_id' IN (SELECT zoho_contact_id FROM public.zoho_contact_links WHERE user_id = _customer_id AND NOT shared)
            -- One Zoho contact can serve two accounts with one phone: never the other account's orders.
            AND NOT EXISTS (SELECT 1 FROM public.orders other WHERE other.zoho_salesorder_id = m.external_id AND other.user_id IS NOT NULL AND other.user_id <> _customer_id))))
  );

  SELECT jsonb_object_agg(key, jsonb_array_length(value)) INTO counts FROM jsonb_each(file) WHERE jsonb_typeof(value) = 'array';

  INSERT INTO public.customer_data_requests (kind, customer_id, customer_label, actor_id, actor_name, actor_email, summary)
  VALUES ('export', _customer_id, file->>'label', auth.uid(), COALESCE(actor.full_name, ''), COALESCE(actor.email, ''), jsonb_build_object('counts', counts));

  RETURN file;
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_customer_data(_customer_id uuid, _confirmation text, _retry boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  actor public.profiles%ROWTYPE := private.require_admin_actor();
  person public.profiles%ROWTYPE;
  earlier public.customer_data_requests%ROWTYPE;
  problems jsonb;
  plan jsonb;
  kept_ids uuid[];
  cleared_ids uuid[];
  all_ids uuid[];
  contact_ids text[];
  sales_order_ids text[];
  all_order_nos text[];
  known_names text[];
  known_name text;
  known_phones text[];
  known_phone text;
  mirror_rows integer;
  request_id uuid;
BEGIN
  IF _confirmation IS DISTINCT FROM 'DELETE' THEN
    RAISE EXCEPTION 'Type DELETE to confirm';
  END IF;

  SELECT * INTO person FROM public.profiles WHERE id = _customer_id FOR UPDATE;
  IF NOT FOUND OR person.status = 'deleted' THEN
    -- No profile: the login went on an earlier try whose reply never arrived, and the profile with it.
    SELECT * INTO earlier FROM public.customer_data_requests
      WHERE customer_id = _customer_id AND kind = 'delete' ORDER BY created_at DESC LIMIT 1;
    IF earlier.id IS NULL AND person.id IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Customer not found';
    END IF;
    RETURN jsonb_build_object('request_id', earlier.id, 'summary', earlier.summary, 'already_done', true);
  END IF;
  IF _retry THEN
    RAISE EXCEPTION 'This customer has not been deleted';
  END IF;

  PERFORM 1 FROM public.orders WHERE user_id = _customer_id FOR UPDATE;
  problems := private.customer_deletion_blockers(_customer_id);
  IF jsonb_array_length(problems) > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'This customer cannot be deleted yet', DETAIL = problems::text;
  END IF;
  plan := private.customer_deletion_plan(_customer_id);

  -- Everything below stays out of the Zoho queue, and the guard on orders lets it through.
  PERFORM set_config('app.zoho_inbound', 'on', true);

  SELECT COALESCE(array_agg(o.id) FILTER (WHERE private.customer_order_is_sale(o)), '{}'),
         COALESCE(array_agg(o.id) FILTER (WHERE NOT private.customer_order_is_sale(o)), '{}'),
         COALESCE(array_agg(o.id), '{}'),
         COALESCE(array_agg(o.zoho_salesorder_id) FILTER (WHERE o.zoho_salesorder_id IS NOT NULL), '{}'),
         COALESCE(array_agg(o.order_no), '{}'),
         COALESCE(array_agg(DISTINCT o.customer_name), '{}')
    INTO kept_ids, cleared_ids, all_ids, sales_order_ids, all_order_nos, known_names
    FROM public.orders o WHERE o.user_id = _customer_id;
  SELECT COALESCE(array_agg(zoho_contact_id), '{}') INTO contact_ids FROM public.zoho_contact_links WHERE user_id = _customer_id AND NOT shared;
  -- Longest first, so a full number is replaced before its last 10 digits.
  SELECT COALESCE(array_agg(p ORDER BY length(p) DESC), '{}') INTO known_phones FROM (
    SELECT DISTINCT p FROM (
      SELECT btrim(customer_phone) AS p FROM public.orders WHERE user_id = _customer_id
      UNION SELECT btrim(shipping_address->>'phone') FROM public.orders WHERE user_id = _customer_id AND jsonb_typeof(shipping_address) = 'object'
      UNION SELECT btrim(person.phone)
      UNION SELECT btrim(phone) FROM auth.users WHERE id = _customer_id
      UNION SELECT right(regexp_replace(COALESCE(customer_phone, ''), '[^0-9]', '', 'g'), 10) FROM public.orders WHERE user_id = _customer_id
      UNION SELECT right(regexp_replace(COALESCE(person.phone, ''), '[^0-9]', '', 'g'), 10)
      UNION SELECT right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) FROM auth.users WHERE id = _customer_id
    ) raw WHERE length(regexp_replace(COALESCE(p, ''), '[^0-9]', '', 'g')) >= 6
  ) phones;

  -- Messages to the admin that repeat an enquiry's details go with the enquiry; names and phones in order alerts are replaced.
  DELETE FROM public.notifications n
    USING private.customer_enquiry_matches(_customer_id) m JOIN public.contact_enquiries e ON e.id = m.enquiry_id
    WHERE n.status = 'enquiry'
      AND (position(e.id::text IN n.message) > 0 OR (btrim(e.email) <> '' AND position(' · ' || lower(e.email) || ' · ' IN lower(n.message)) > 0));
  DELETE FROM public.contact_enquiries WHERE id IN (SELECT enquiry_id FROM private.customer_enquiry_matches(_customer_id));
  DELETE FROM public.notifications WHERE recipient_id = _customer_id;
  FOREACH known_name IN ARRAY array_append(known_names, person.full_name) LOOP
    CONTINUE WHEN btrim(COALESCE(known_name, '')) = '';
    IF length(btrim(known_name)) >= 3 THEN
      -- Payment alerts cut a name to 60 characters.
      UPDATE public.notifications SET
          title = replace(replace(title, known_name, 'A customer'), left(known_name, 60), 'A customer'),
          message = replace(replace(message, known_name, 'A customer'), left(known_name, 60), 'A customer')
        WHERE order_id = ANY (all_ids) OR order_no = ANY (all_order_nos);
    ELSE
      -- Too short to swap anywhere in a sentence: only where a payment alert names the customer.
      UPDATE public.notifications SET message = replace(message, 'Customer: ' || known_name || ',', 'Customer: A customer,')
        WHERE order_id = ANY (all_ids) OR order_no = ANY (all_order_nos);
    END IF;
  END LOOP;
  FOREACH known_phone IN ARRAY known_phones LOOP
    UPDATE public.notifications SET message = replace(message, known_phone, 'phone removed')
      WHERE order_id = ANY (all_ids) OR order_no = ANY (all_order_nos);
  END LOOP;

  DELETE FROM public.addresses WHERE user_id = _customer_id;
  DELETE FROM public.customer_settings WHERE user_id = _customer_id;
  DELETE FROM public.product_reviews WHERE customer_id = _customer_id;
  DELETE FROM public.crm_notes WHERE subject_type = 'customer' AND subject_id = _customer_id::text;
  DELETE FROM public.vendor_applications WHERE applicant_id = _customer_id;

  -- Sales keep the name, address and GSTIN. The order's address also carries a phone and a link to the saved address.
  UPDATE public.orders SET
      user_id = NULL, customer_email = '', customer_phone = NULL,
      shipping_address = CASE WHEN jsonb_typeof(shipping_address) = 'object'
        THEN shipping_address - ARRAY['id', 'phone', 'mobile', 'email', 'latitude', 'longitude', 'location_accuracy_m', 'located_at']
        ELSE shipping_address END
    WHERE id = ANY (kept_ids);
  UPDATE public.orders SET
      user_id = NULL, customer_name = 'Deleted customer', customer_email = '', customer_phone = NULL,
      customer_gstin = NULL, business_legal_name = NULL, shipping_address = NULL
    WHERE id = ANY (cleared_ids);

  -- These stay as records, no longer tied to a person's account. A UTR must stay: the duplicate checks read it.
  UPDATE public.invoices SET user_id = NULL WHERE user_id = _customer_id;
  UPDATE public.payments SET user_id = NULL WHERE user_id = _customer_id;
  UPDATE public.upi_payment_submissions SET user_id = NULL WHERE user_id = _customer_id OR order_id = ANY (all_ids);
  UPDATE public.upi_payment_submissions SET customer_name = 'Deleted customer' WHERE order_id = ANY (cleared_ids);
  UPDATE public.return_requests SET customer_id = NULL WHERE customer_id = _customer_id;
  DELETE FROM public.policy_acceptance WHERE user_id = _customer_id AND (order_id IS NULL OR order_id = ANY (cleared_ids));
  UPDATE public.policy_acceptance SET user_id = NULL WHERE user_id = _customer_id;

  -- The Zoho contact stays in Zoho. Dropping the link stops a Zoho edit being copied back to the site.
  DELETE FROM public.zoho_contact_links WHERE user_id = _customer_id;
  DELETE FROM public.zoho_sync_outbox WHERE entity_type = 'customer' AND entity_id = _customer_id::text;
  UPDATE public.zoho_sync_outbox SET last_error = NULL WHERE entity_id = ANY (SELECT id::text FROM unnest(all_ids) AS id) AND status = 'complete';
  -- The site's own copy of Zoho's sales orders. It refills from Zoho at the next mirror refresh.
  DELETE FROM public.zoho_commerce_sync_data
    WHERE resource = 'sales_orders' AND (external_id = ANY (sales_order_ids) OR (payload->>'customer_id' = ANY (contact_ids)
      -- Not the orders of another account that shares this Zoho contact.
      AND NOT EXISTS (SELECT 1 FROM public.orders other WHERE other.zoho_salesorder_id = external_id AND other.user_id IS NOT NULL AND other.user_id <> _customer_id)));
  GET DIAGNOSTICS mirror_rows = ROW_COUNT;
  IF mirror_rows > 0 THEN
    UPDATE public.zoho_commerce_sync_state SET record_count = GREATEST(0, record_count - mirror_rows) WHERE resource = 'sales_orders';
  END IF;

  UPDATE public.profiles SET
      full_name = 'Deleted customer', email = '', phone = NULL, company = NULL, gstin = NULL, avatar_url = NULL,
      business_city = NULL, business_address = NULL, status = 'deleted'
    WHERE id = _customer_id;

  INSERT INTO public.customer_data_requests (kind, customer_id, customer_label, actor_id, actor_name, actor_email, summary)
  VALUES ('delete', _customer_id, private.customer_data_label(person.full_name, person.phone, person.email),
    auth.uid(), COALESCE(actor.full_name, ''), COALESCE(actor.email, ''), plan)
  RETURNING id INTO request_id;

  RETURN jsonb_build_object('request_id', request_id, 'summary', plan, 'already_done', false);
END $$;
