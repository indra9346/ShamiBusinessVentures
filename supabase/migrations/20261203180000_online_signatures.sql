-- Online signatures from channel partners and staff (3 Dec 2026). The owner posted a SignuDoc ad (a free DocuSign
-- clone) in the group: "Integrate this for getting signatures from channel partners and staff online". Partners and
-- staff already sign in to grainbazar.com, so the signing lives here instead of in a second app:
--   * Head office (an admin) sends a document to one partner or employee: a letter, agreement or handover sheet
--     written on the page, with an optional attached PDF or photo. It cannot be edited after it is sent.
--   * The signer opens it in their own panel (/partner/documents, /staff/documents), opens the attached file if any,
--     types their full name, draws their signature with a finger, ticks the consent and signs; or declines with a
--     reason.
--   * Recorded with it: the drawn signature, the typed name, the date and time, the IP address and the browser the
--     database saw (read from the request, never sent by the page), and the SHA-256 fingerprint of what was signed.
--     The signer's page sends back the fingerprint of the text and file it showed; a different one is refused.
--   * Every step goes in an audit trail (sent, opened, file opened, reminded, signed, declined, cancelled) that nobody
--     can change or delete. A sent document's text, file and signer can't change, and a finished one is frozen.
--   * Head office sees who signed what and when, and anyone who may open it downloads the signed PDF with its
--     certificate (built in the browser from these rows).
--
-- Safety: no table rights for anyone but the functions below; the signer reads only their own documents; the attached
-- files sit in a private bucket that only admins write and that a signer reads only for their own document.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;
CREATE SEQUENCE IF NOT EXISTS public.sign_document_no_seq;

CREATE TABLE IF NOT EXISTS public.sign_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_no text NOT NULL UNIQUE DEFAULT ('SIGN-' || lpad(nextval('public.sign_document_no_seq')::text, 6, '0')),
  kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('partner_agreement', 'appointment_letter', 'handover_sheet', 'code_of_conduct', 'other')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 3 AND 120),
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 30000),
  attachment_path text,
  attachment_name text,
  attachment_sha256 text CHECK (attachment_sha256 ~ '^[0-9a-f]{64}$'),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  signer_kind text NOT NULL CHECK (signer_kind IN ('partner', 'staff')),
  partner_id uuid REFERENCES public.channel_partners(id) ON DELETE SET NULL,
  employee_id uuid REFERENCES public.staff_employees(id) ON DELETE SET NULL,
  signer_name text NOT NULL,
  signer_role text NOT NULL DEFAULT '',
  branch_id text REFERENCES public.branches(id) ON DELETE SET NULL,
  godown_name text NOT NULL DEFAULT '',
  due_on date,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'signed', 'declined', 'cancelled')),
  sent_by uuid,
  sent_by_name text NOT NULL DEFAULT '',
  sent_ip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  first_viewed_at timestamptz,
  signed_at timestamptz,
  signed_name text,
  signature_png text CHECK (signature_png IS NULL OR (signature_png LIKE 'data:image/png;base64,%' AND length(signature_png) <= 400000)),
  signed_ip text,
  signed_user_agent text,
  consent_text text,
  declined_at timestamptz,
  decline_reason text,
  cancelled_at timestamptz,
  cancelled_by_name text,
  cancel_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'signed' OR (signed_at IS NOT NULL AND signature_png IS NOT NULL AND length(trim(coalesce(signed_name, ''))) >= 2))
);
CREATE INDEX IF NOT EXISTS sign_documents_partner_idx ON public.sign_documents (partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sign_documents_employee_idx ON public.sign_documents (employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sign_documents_status_idx ON public.sign_documents (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sign_document_events (
  id bigserial PRIMARY KEY,
  document_id uuid NOT NULL REFERENCES public.sign_documents(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('sent', 'viewed', 'attachment_opened', 'reminded', 'signed', 'declined', 'cancelled')),
  at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_name text NOT NULL DEFAULT '',
  ip text NOT NULL DEFAULT '',
  user_agent text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sign_document_events_doc_idx ON public.sign_document_events (document_id, at, id);

ALTER TABLE public.sign_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sign_document_events ENABLE ROW LEVEL SECURITY;
-- Supabase grants new tables to anon and authenticated by default: take that back first. Reading only, through RLS.
REVOKE ALL ON public.sign_documents, public.sign_document_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.sign_document_no_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.sign_documents, public.sign_document_events TO authenticated;
GRANT ALL ON public.sign_documents, public.sign_document_events TO service_role;

-- ---------------------------------------------------------------- who is asking

/** The caller's active channel partner record, or NULL. */
CREATE OR REPLACE FUNCTION private.my_partner_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT id FROM public.channel_partners WHERE user_id = auth.uid() AND status = 'active' LIMIT 1
$function$;
/** The caller's active staff record, or NULL. */
CREATE OR REPLACE FUNCTION private.my_employee_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT id FROM public.staff_employees WHERE user_id = auth.uid() AND status = 'active' LIMIT 1
$function$;
REVOKE ALL ON FUNCTION private.my_partner_id(), private.my_employee_id() FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.my_partner_id(), private.my_employee_id() TO authenticated;

/** Is the caller the signer of this document (an active partner or employee it was sent to)? */
CREATE OR REPLACE FUNCTION private.is_my_sign_document(_partner_id uuid, _employee_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  -- Never NULL: "NOT NULL" would let a caller who is neither through.
  SELECT coalesce(auth.uid() IS NOT NULL AND (
    (_partner_id IS NOT NULL AND _partner_id IS NOT DISTINCT FROM private.my_partner_id())
    OR (_employee_id IS NOT NULL AND _employee_id IS NOT DISTINCT FROM private.my_employee_id())), false)
$function$;
REVOKE ALL ON FUNCTION private.is_my_sign_document(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_my_sign_document(uuid, uuid) TO authenticated;

/** One request header as PostgREST passed it (lower-case name), or ''. Never fails. */
CREATE OR REPLACE FUNCTION private.request_header(_name text)
RETURNS text LANGUAGE plpgsql STABLE AS $function$
DECLARE raw text := current_setting('request.headers', true);
BEGIN
  IF raw IS NULL OR raw = '' THEN RETURN ''; END IF;
  RETURN coalesce(raw::json ->> _name, '');
EXCEPTION WHEN others THEN RETURN '';
END $function$;
/** The address the request came from: the visitor's own, as Supabase's edge saw it. */
CREATE OR REPLACE FUNCTION private.request_ip()
RETURNS text LANGUAGE sql STABLE AS $function$
  SELECT left(coalesce(
    nullif(trim(private.request_header('cf-connecting-ip')), ''),
    nullif(trim(split_part(private.request_header('x-forwarded-for'), ',', 1)), ''),
    nullif(trim(private.request_header('x-real-ip')), ''),
    ''), 64)
$function$;
CREATE OR REPLACE FUNCTION private.request_device()
RETURNS text LANGUAGE sql STABLE AS $function$ SELECT left(private.request_header('user-agent'), 400) $function$;
REVOKE ALL ON FUNCTION private.request_header(text), private.request_ip(), private.request_device() FROM PUBLIC, anon, authenticated;

/** The admin's name for the record. */
CREATE OR REPLACE FUNCTION private.admin_display_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT coalesce(
    (SELECT nullif(trim(p.full_name), '') FROM public.profiles p WHERE p.id = auth.uid()),
    (SELECT nullif(trim(u.email), '') FROM auth.users u WHERE u.id = auth.uid()),
    'Head office')
$function$;
REVOKE ALL ON FUNCTION private.admin_display_name() FROM PUBLIC, anon, authenticated;

/** What is signed, as one fingerprint: title, text and the attached file's own fingerprint. The page computes the same. */
CREATE OR REPLACE FUNCTION private.sign_content_sha256(_title text, _body text, _attachment_sha256 text)
RETURNS text LANGUAGE sql IMMUTABLE AS $function$
  SELECT encode(sha256(convert_to(_title || E'\n\n' || _body || E'\n\nAttachment: ' || coalesce(_attachment_sha256, ''), 'UTF8')), 'hex')
$function$;
REVOKE ALL ON FUNCTION private.sign_content_sha256(text, text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- reading

DROP POLICY IF EXISTS sign_documents_read ON public.sign_documents;
CREATE POLICY sign_documents_read ON public.sign_documents FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR private.is_my_sign_document(partner_id, employee_id));
DROP POLICY IF EXISTS sign_document_events_read ON public.sign_document_events;
CREATE POLICY sign_document_events_read ON public.sign_document_events FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') OR EXISTS (
    SELECT 1 FROM public.sign_documents d WHERE d.id = document_id AND private.is_my_sign_document(d.partner_id, d.employee_id)));

-- ---------------------------------------------------------------- nothing changes behind anyone's back

/**
 * A sent document's text, file, fingerprint and signer never change; a signed, declined or cancelled one is frozen.
 * The signer's record may go (an account deleted): the name stays on the document.
 */
CREATE OR REPLACE FUNCTION private.sign_documents_guard()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Signature records are kept: cancel the document instead'; END IF;
  IF NEW.doc_no IS DISTINCT FROM OLD.doc_no OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
     OR NEW.attachment_name IS DISTINCT FROM OLD.attachment_name OR NEW.attachment_sha256 IS DISTINCT FROM OLD.attachment_sha256
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256 OR NEW.signer_kind IS DISTINCT FROM OLD.signer_kind
     OR NEW.signer_name IS DISTINCT FROM OLD.signer_name OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.sent_by IS DISTINCT FROM OLD.sent_by OR NEW.sent_by_name IS DISTINCT FROM OLD.sent_by_name
     OR (NEW.partner_id IS DISTINCT FROM OLD.partner_id AND NEW.partner_id IS NOT NULL)
     OR (NEW.employee_id IS DISTINCT FROM OLD.employee_id AND NEW.employee_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A sent document cannot be changed: cancel it and send a new one';
  END IF;
  IF OLD.status <> 'sent' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
     OR NEW.signature_png IS DISTINCT FROM OLD.signature_png OR NEW.signed_name IS DISTINCT FROM OLD.signed_name
     OR NEW.signed_ip IS DISTINCT FROM OLD.signed_ip OR NEW.signed_user_agent IS DISTINCT FROM OLD.signed_user_agent
     OR NEW.declined_at IS DISTINCT FROM OLD.declined_at OR NEW.decline_reason IS DISTINCT FROM OLD.decline_reason
     OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason) THEN
    RAISE EXCEPTION 'This document is already %', OLD.status;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
DROP TRIGGER IF EXISTS sign_documents_guard ON public.sign_documents;
CREATE TRIGGER sign_documents_guard BEFORE UPDATE OR DELETE ON public.sign_documents
  FOR EACH ROW EXECUTE FUNCTION private.sign_documents_guard();

CREATE OR REPLACE FUNCTION private.sign_events_guard()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  RAISE EXCEPTION 'The signing audit trail cannot be changed or deleted';
END $function$;
DROP TRIGGER IF EXISTS sign_document_events_guard ON public.sign_document_events;
CREATE TRIGGER sign_document_events_guard BEFORE UPDATE OR DELETE ON public.sign_document_events
  FOR EACH ROW EXECUTE FUNCTION private.sign_events_guard();

/** One line of the audit trail, with the request's address and browser. */
CREATE OR REPLACE FUNCTION private.sign_event(_document_id uuid, _event text, _actor_name text, _note text DEFAULT '')
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $function$
  INSERT INTO public.sign_document_events (document_id, event, actor_id, actor_name, ip, user_agent, note)
  VALUES (_document_id, _event, auth.uid(), coalesce(_actor_name, ''), private.request_ip(), private.request_device(), left(coalesce(_note, ''), 500))
$function$;
REVOKE ALL ON FUNCTION private.sign_event(uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- head office

/**
 * Sends a document to one partner (_signer_kind 'partner') or employee ('staff'). Admins only. The attached file, if
 * any, was uploaded first to sign-documents/<folder>/<file>; the page gives its name and fingerprint. Returns the new
 * document's id and number.
 */
CREATE OR REPLACE FUNCTION public.send_sign_document(
  _kind text, _title text, _body text, _signer_kind text, _signer_id uuid, _due_on date DEFAULT NULL,
  _attachment_path text DEFAULT NULL, _attachment_name text DEFAULT NULL, _attachment_sha256 text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  clean_title text := regexp_replace(trim(coalesce(_title, '')), '\s+', ' ', 'g');
  clean_body text := trim(both E'\n' FROM replace(replace(coalesce(_body, ''), E'\r\n', E'\n'), E'\r', E'\n'));
  file_path text := nullif(trim(coalesce(_attachment_path, '')), '');
  file_hash text := nullif(lower(trim(coalesce(_attachment_sha256, ''))), '');
  who record;
  doc public.sign_documents%ROWTYPE;
  admin_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only head office can send documents to sign'; END IF;
  IF length(clean_title) < 3 OR length(clean_title) > 120 THEN RAISE EXCEPTION 'Give the document a title (3 to 120 letters)'; END IF;
  IF length(clean_body) > 30000 THEN RAISE EXCEPTION 'The text is too long: keep it under 30,000 letters, or attach it as a PDF'; END IF;
  IF clean_body ~ '_{4,}' THEN RAISE EXCEPTION 'Fill in the blanks (____) before sending'; END IF;
  IF length(clean_body) < 20 AND file_path IS NULL THEN RAISE EXCEPTION 'Write the document, or attach it as a PDF or photo'; END IF;
  IF coalesce(_kind, '') NOT IN ('partner_agreement', 'appointment_letter', 'handover_sheet', 'code_of_conduct', 'other') THEN
    RAISE EXCEPTION 'Choose what kind of document this is';
  END IF;
  IF (file_path IS NULL) <> (file_hash IS NULL) THEN RAISE EXCEPTION 'The attached file did not finish uploading: attach it again'; END IF;
  IF file_path IS NOT NULL THEN
    IF file_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'The attached file did not finish uploading: attach it again'; END IF;
    IF file_path !~ '^[A-Za-z0-9_-]+/[A-Za-z0-9._-]+$' THEN RAISE EXCEPTION 'The attached file did not finish uploading: attach it again'; END IF;
  END IF;
  IF _due_on IS NOT NULL AND _due_on < (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'The sign-by date is already past'; END IF;

  IF _signer_kind = 'partner' THEN
    SELECT p.id, p.name, 'Channel partner' AS role, p.branch_id, coalesce(b.name, p.branch_id) AS godown, p.user_id
      INTO who FROM public.channel_partners p LEFT JOIN public.branches b ON b.id = p.branch_id
      WHERE p.id = _signer_id AND p.status = 'active';
  ELSIF _signer_kind = 'staff' THEN
    SELECT e.id, e.name, coalesce(nullif(trim(e.designation), ''), 'Staff') AS role, e.branch_id, coalesce(b.name, e.branch_id) AS godown, e.user_id
      INTO who FROM public.staff_employees e LEFT JOIN public.branches b ON b.id = e.branch_id
      WHERE e.id = _signer_id AND e.status = 'active';
  ELSE
    RAISE EXCEPTION 'Choose a channel partner or a staff member';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not an active channel partner or staff member'; END IF;

  admin_name := private.admin_display_name();
  INSERT INTO public.sign_documents (kind, title, body, attachment_path, attachment_name, attachment_sha256, content_sha256,
    signer_kind, partner_id, employee_id, signer_name, signer_role, branch_id, godown_name, due_on, sent_by, sent_by_name, sent_ip)
  VALUES (_kind, clean_title, clean_body, file_path,
    CASE WHEN file_path IS NULL THEN NULL ELSE left(coalesce(nullif(trim(_attachment_name), ''), 'Attached file'), 120) END,
    file_hash, private.sign_content_sha256(clean_title, clean_body, file_hash),
    _signer_kind, CASE WHEN _signer_kind = 'partner' THEN who.id END, CASE WHEN _signer_kind = 'staff' THEN who.id END,
    who.name, who.role, who.branch_id, who.godown, _due_on, auth.uid(), admin_name, private.request_ip())
  RETURNING * INTO doc;
  PERFORM private.sign_event(doc.id, 'sent', admin_name, format('To %s (%s, %s)', who.name, who.role, who.godown));
  INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
  VALUES (who.user_id, _signer_kind, 'Document to sign',
    format('%s sent you "%s" (%s) to sign. Open Documents to sign in your Grain Bazar panel.', admin_name, clean_title, doc.doc_no), 'unread');
  RETURN jsonb_build_object('id', doc.id, 'doc_no', doc.doc_no);
END $function$;
REVOKE ALL ON FUNCTION public.send_sign_document(text, text, text, text, uuid, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_sign_document(text, text, text, text, uuid, date, text, text, text) TO authenticated;

/** Head office withdraws a document that is still waiting. A reason is required; it stays in the record. */
CREATE OR REPLACE FUNCTION public.cancel_sign_document(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  doc public.sign_documents%ROWTYPE;
  why text := trim(coalesce(_reason, ''));
  admin_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only head office can cancel a document'; END IF;
  IF length(why) < 3 THEN RAISE EXCEPTION 'Say why it is cancelled'; END IF;
  SELECT * INTO doc FROM public.sign_documents WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF doc.status <> 'sent' THEN RAISE EXCEPTION 'This document is already %', doc.status; END IF;
  admin_name := private.admin_display_name();
  UPDATE public.sign_documents SET status = 'cancelled', cancelled_at = now(), cancelled_by_name = admin_name, cancel_reason = left(why, 300)
  WHERE id = _id;
  PERFORM private.sign_event(_id, 'cancelled', admin_name, left(why, 300));
END $function$;
REVOKE ALL ON FUNCTION public.cancel_sign_document(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sign_document(uuid, text) TO authenticated;

/** Head office reminds the signer (a notification, and a line in the trail). At most once an hour. */
CREATE OR REPLACE FUNCTION public.remind_sign_document(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  doc public.sign_documents%ROWTYPE;
  signer_user uuid;
  admin_name text;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only head office can send a reminder'; END IF;
  SELECT * INTO doc FROM public.sign_documents WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;
  IF doc.status <> 'sent' THEN RAISE EXCEPTION 'This document is already %', doc.status; END IF;
  IF EXISTS (SELECT 1 FROM public.sign_document_events e WHERE e.document_id = _id AND e.event IN ('sent', 'reminded') AND e.at > now() - interval '1 hour') THEN
    RAISE EXCEPTION 'A reminder already went in the last hour';
  END IF;
  signer_user := CASE WHEN doc.signer_kind = 'partner' THEN (SELECT user_id FROM public.channel_partners WHERE id = doc.partner_id)
                      ELSE (SELECT user_id FROM public.staff_employees WHERE id = doc.employee_id) END;
  admin_name := private.admin_display_name();
  IF signer_user IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
    VALUES (signer_user, doc.signer_kind, 'Reminder: document to sign',
      format('Please sign "%s" (%s). Open Documents to sign in your Grain Bazar panel.', doc.title, doc.doc_no), 'unread');
  END IF;
  PERFORM private.sign_event(_id, 'reminded', admin_name);
END $function$;
REVOKE ALL ON FUNCTION public.remind_sign_document(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remind_sign_document(uuid) TO authenticated;

-- ---------------------------------------------------------------- the signer

/**
 * The signer opened the document ('document') or its attached file ('attachment'). The first opening is noted on the
 * document; each kind is written to the trail at most once every 10 minutes, so a reload does not flood it.
 */
CREATE OR REPLACE FUNCTION public.sign_document_seen(_id uuid, _what text DEFAULT 'document')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  doc public.sign_documents%ROWTYPE;
  ev text := CASE WHEN _what = 'attachment' THEN 'attachment_opened' ELSE 'viewed' END;
BEGIN
  SELECT * INTO doc FROM public.sign_documents WHERE id = _id;
  IF NOT FOUND OR NOT private.is_my_sign_document(doc.partner_id, doc.employee_id) THEN RAISE EXCEPTION 'This document was not sent to you'; END IF;
  IF ev = 'attachment_opened' AND doc.attachment_path IS NULL THEN RETURN; END IF;
  IF doc.status = 'sent' AND doc.first_viewed_at IS NULL THEN UPDATE public.sign_documents SET first_viewed_at = now() WHERE id = _id; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sign_document_events e WHERE e.document_id = _id AND e.event = ev AND e.actor_id = auth.uid()
                 AND e.at > now() - interval '10 minutes') THEN
    PERFORM private.sign_event(_id, ev, doc.signer_name);
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.sign_document_seen(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_document_seen(uuid, text) TO authenticated;

/**
 * The signer signs: their full name as typed, the drawn signature (a PNG data URL), the fingerprint of what their page
 * showed, and that they ticked the consent (its exact words are kept). The attached file must have been opened first.
 */
CREATE OR REPLACE FUNCTION public.sign_document(_id uuid, _signed_name text, _signature_png text, _content_sha256 text, _consent_text text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  doc public.sign_documents%ROWTYPE;
  typed text := regexp_replace(trim(coalesce(_signed_name, '')), '\s+', ' ', 'g');
  png text := coalesce(_signature_png, '');
  consent text := trim(coalesce(_consent_text, ''));
BEGIN
  SELECT * INTO doc FROM public.sign_documents WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT private.is_my_sign_document(doc.partner_id, doc.employee_id) THEN RAISE EXCEPTION 'This document was not sent to you'; END IF;
  IF doc.status <> 'sent' THEN RAISE EXCEPTION 'This document is already %', doc.status; END IF;
  IF lower(coalesce(_content_sha256, '')) <> doc.content_sha256 THEN
    RAISE EXCEPTION 'The document on your screen is not the one that was sent. Open it again.';
  END IF;
  IF length(typed) < 2 OR length(typed) > 80 THEN RAISE EXCEPTION 'Type your full name'; END IF;
  IF png NOT LIKE 'data:image/png;base64,%' OR length(png) < 200 THEN RAISE EXCEPTION 'Draw your signature in the box'; END IF;
  IF length(png) > 400000 THEN RAISE EXCEPTION 'The signature picture is too large. Clear it and sign again.'; END IF;
  IF length(consent) < 20 THEN RAISE EXCEPTION 'Tick the box to agree to sign electronically'; END IF;
  IF doc.attachment_path IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.sign_document_events e WHERE e.document_id = _id AND e.event = 'attachment_opened' AND e.actor_id = auth.uid()) THEN
    RAISE EXCEPTION 'Open the attached file before signing';
  END IF;
  UPDATE public.sign_documents SET status = 'signed', signed_at = now(), signed_name = typed, signature_png = png,
    signed_ip = private.request_ip(), signed_user_agent = private.request_device(), consent_text = left(consent, 500),
    first_viewed_at = coalesce(first_viewed_at, now())
  WHERE id = _id RETURNING * INTO doc;
  PERFORM private.sign_event(_id, 'signed', typed, format('Signed as "%s"', typed));
  INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
  SELECT ur.user_id, 'admin', 'Document signed',
    format('%s signed "%s" (%s). See Admin > Documents to sign.', doc.signer_name, doc.title, doc.doc_no), 'unread'
  FROM public.user_roles ur WHERE ur.role = 'admin';
  RETURN jsonb_build_object('status', doc.status, 'signed_at', doc.signed_at);
END $function$;
REVOKE ALL ON FUNCTION public.sign_document(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_document(uuid, text, text, text, text) TO authenticated;

/** The signer refuses to sign, with a reason; head office is told. */
CREATE OR REPLACE FUNCTION public.decline_sign_document(_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  doc public.sign_documents%ROWTYPE;
  why text := trim(coalesce(_reason, ''));
BEGIN
  SELECT * INTO doc FROM public.sign_documents WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR NOT private.is_my_sign_document(doc.partner_id, doc.employee_id) THEN RAISE EXCEPTION 'This document was not sent to you'; END IF;
  IF doc.status <> 'sent' THEN RAISE EXCEPTION 'This document is already %', doc.status; END IF;
  IF length(why) < 3 THEN RAISE EXCEPTION 'Say why you are not signing'; END IF;
  UPDATE public.sign_documents SET status = 'declined', declined_at = now(), decline_reason = left(why, 300),
    first_viewed_at = coalesce(first_viewed_at, now())
  WHERE id = _id;
  PERFORM private.sign_event(_id, 'declined', doc.signer_name, left(why, 300));
  INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
  SELECT ur.user_id, 'admin', 'Document not signed',
    format('%s declined "%s" (%s): %s', doc.signer_name, doc.title, doc.doc_no, left(why, 200)), 'unread'
  FROM public.user_roles ur WHERE ur.role = 'admin';
END $function$;
REVOKE ALL ON FUNCTION public.decline_sign_document(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_sign_document(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- the attached files

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('sign-documents', 'sign-documents', false, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf', 'image/jpeg', 'image/png'];
DROP POLICY IF EXISTS sign_documents_files_read ON storage.objects;
CREATE POLICY sign_documents_files_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'sign-documents' AND (public.has_role(auth.uid(), 'admin') OR EXISTS (
    SELECT 1 FROM public.sign_documents d WHERE d.attachment_path = storage.objects.name AND private.is_my_sign_document(d.partner_id, d.employee_id))));
DROP POLICY IF EXISTS sign_documents_files_admin_insert ON storage.objects;
CREATE POLICY sign_documents_files_admin_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'sign-documents' AND public.has_role(auth.uid(), 'admin'));
-- No update or delete: a file a document points at stays exactly as it was signed.

NOTIFY pgrst, 'reload schema';

COMMIT;
