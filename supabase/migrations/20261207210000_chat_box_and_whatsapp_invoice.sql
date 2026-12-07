-- In-app chat (owner, 7 Dec 2026: "Chat Box option in app") and the invoice on WhatsApp after payment ("After payment
-- received invoice get in whatsapp to customer").
--
-- Chat: one conversation per person (customer, guest, channel partner or godown staff) with head office. People read
-- only their own conversation; admins read all. Nobody writes the tables directly: chat_send (the person),
-- chat_office_reply (an admin) and chat_mark_read do, with a limit against floods. Both tables are in the realtime
-- publication, so new messages show at once (row security still decides who receives them).
--
-- WhatsApp invoice: order_customer_messages also keeps 'invoice_whatsapp' (sent automatically through the WhatsApp
-- Cloud API, once per order) and 'invoice_whatsapp_share' (head office or the godown shared the invoice link from
-- WhatsApp on their phone). The admin's switch is settings.whatsapp_invoice (off at first).
--
-- Only adds (and widens one check). Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.chat_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  who text NOT NULL DEFAULT 'customer' CHECK (who IN ('customer', 'guest', 'partner', 'staff')),
  name text NOT NULL DEFAULT '' CHECK (length(name) <= 120),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  branch_id text REFERENCES public.branches(id) ON DELETE SET NULL,
  last_message text NOT NULL DEFAULT '' CHECK (length(last_message) <= 200),
  last_from text NOT NULL DEFAULT 'user' CHECK (last_from IN ('user', 'office')),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  user_unread integer NOT NULL DEFAULT 0 CHECK (user_unread >= 0),
  office_unread integer NOT NULL DEFAULT 0 CHECK (office_unread >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_threads_recent_idx ON public.chat_threads (last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES public.chat_threads(id) ON DELETE CASCADE,
  sender text NOT NULL CHECK (sender IN ('user', 'office')),
  sender_id uuid,
  sender_name text NOT NULL DEFAULT '' CHECK (length(sender_name) <= 120),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_messages_thread_idx ON public.chat_messages (thread_id, id);
CREATE INDEX IF NOT EXISTS chat_messages_sender_recent_idx ON public.chat_messages (sender_id, created_at DESC);

ALTER TABLE public.chat_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_threads, public.chat_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.chat_messages_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.chat_threads, public.chat_messages TO authenticated;
GRANT ALL ON public.chat_threads, public.chat_messages TO service_role;
GRANT ALL ON SEQUENCE public.chat_messages_id_seq TO service_role;

DROP POLICY IF EXISTS chat_threads_read ON public.chat_threads;
CREATE POLICY chat_threads_read ON public.chat_threads FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS chat_messages_read ON public.chat_messages;
CREATE POLICY chat_messages_read ON public.chat_messages FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin')
         OR EXISTS (SELECT 1 FROM public.chat_threads t WHERE t.id = chat_messages.thread_id AND t.user_id = auth.uid()));

/** The signed-in person writes to head office (their conversation starts with the first message). */
CREATE OR REPLACE FUNCTION public.chat_send(_body text, _name text DEFAULT NULL, _phone text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  msg text := btrim(COALESCE(_body, ''));
  who_ text;
  nm text;
  ph text;
  br text;
  recent integer;
  t public.chat_threads%ROWTYPE;
  m public.chat_messages%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in to chat with us'; END IF;
  IF msg = '' THEN RAISE EXCEPTION 'Type a message'; END IF;
  IF length(msg) > 1000 THEN RAISE EXCEPTION 'A message can have at most 1000 characters'; END IF;
  -- Against floods: 8 a minute, 200 a day from one person.
  SELECT count(*) INTO recent FROM public.chat_messages
   WHERE sender_id = me AND sender = 'user' AND created_at > now() - interval '1 minute';
  IF recent >= 8 THEN RAISE EXCEPTION 'Too many messages in a minute. Please wait a moment.'; END IF;
  SELECT count(*) INTO recent FROM public.chat_messages
   WHERE sender_id = me AND sender = 'user' AND created_at > now() - interval '1 day';
  IF recent >= 200 THEN RAISE EXCEPTION 'Too many messages today. Please call us.'; END IF;

  -- Who is writing: a godown's channel partner, godown staff, or a customer (a guest when signed in without a login).
  SELECT 'partner', p.name, p.phone, p.branch_id INTO who_, nm, ph, br FROM public.channel_partners p WHERE p.user_id = me AND p.status = 'active';
  IF who_ IS NULL THEN
    SELECT 'staff', s.name, s.phone, s.branch_id INTO who_, nm, ph, br FROM public.staff_employees s WHERE s.user_id = me AND s.status = 'active';
  END IF;
  IF who_ IS NULL THEN
    who_ := CASE WHEN COALESCE((SELECT u.is_anonymous FROM auth.users u WHERE u.id = me), false) THEN 'guest' ELSE 'customer' END;
    SELECT NULLIF(btrim(pr.full_name), ''), NULLIF(btrim(pr.phone), '') INTO nm, ph FROM public.profiles pr WHERE pr.id = me;
    nm := COALESCE(nm, NULLIF(btrim(_name), ''), (SELECT NULLIF(btrim(u.raw_user_meta_data->>'full_name'), '') FROM auth.users u WHERE u.id = me),
                   (SELECT NULLIF(btrim(u.email), '') FROM auth.users u WHERE u.id = me), 'Customer');
    ph := COALESCE(ph, NULLIF(btrim(_phone), ''), (SELECT NULLIF(btrim(u.raw_user_meta_data->>'phone'), '') FROM auth.users u WHERE u.id = me),
                   (SELECT NULLIF(btrim(u.phone), '') FROM auth.users u WHERE u.id = me), '');
  END IF;

  INSERT INTO public.chat_threads AS ct (user_id, who, name, phone, branch_id)
  VALUES (me, who_, left(COALESCE(nm, ''), 120), left(COALESCE(ph, ''), 20), br)
  ON CONFLICT (user_id) DO UPDATE SET who = EXCLUDED.who, name = EXCLUDED.name,
    phone = CASE WHEN EXCLUDED.phone <> '' THEN EXCLUDED.phone ELSE ct.phone END, branch_id = EXCLUDED.branch_id
  RETURNING * INTO t;
  INSERT INTO public.chat_messages (thread_id, sender, sender_id, sender_name, body)
  VALUES (t.id, 'user', me, t.name, msg) RETURNING * INTO m;
  UPDATE public.chat_threads SET last_message = left(msg, 200), last_from = 'user', last_message_at = m.created_at,
    office_unread = office_unread + 1, user_unread = 0
  WHERE id = t.id;
  RETURN jsonb_build_object('thread_id', t.id, 'id', m.id, 'created_at', m.created_at);
END;
$function$;

/** Head office answers a conversation (admins only). */
CREATE OR REPLACE FUNCTION public.chat_office_reply(_thread uuid, _body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  msg text := btrim(COALESCE(_body, ''));
  nm text;
  m public.chat_messages%ROWTYPE;
BEGIN
  IF me IS NULL OR NOT public.has_role(me, 'admin') THEN RAISE EXCEPTION 'Only head office can answer chats'; END IF;
  IF msg = '' THEN RAISE EXCEPTION 'Type a message'; END IF;
  IF length(msg) > 1000 THEN RAISE EXCEPTION 'A message can have at most 1000 characters'; END IF;
  PERFORM 1 FROM public.chat_threads WHERE id = _thread FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Chat not found'; END IF;
  SELECT NULLIF(btrim(full_name), '') INTO nm FROM public.profiles WHERE id = me;
  INSERT INTO public.chat_messages (thread_id, sender, sender_id, sender_name, body)
  VALUES (_thread, 'office', me, left(COALESCE(nm, 'Head office'), 120), msg) RETURNING * INTO m;
  UPDATE public.chat_threads SET last_message = left(msg, 200), last_from = 'office', last_message_at = m.created_at,
    user_unread = user_unread + 1, office_unread = 0
  WHERE id = _thread;
  RETURN jsonb_build_object('thread_id', _thread, 'id', m.id, 'created_at', m.created_at);
END;
$function$;

/** The person's own conversation (or, for an admin, the one they opened) is read. */
CREATE OR REPLACE FUNCTION public.chat_mark_read(_thread uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
BEGIN
  IF me IS NULL THEN RETURN; END IF;
  UPDATE public.chat_threads SET user_unread = 0 WHERE id = _thread AND user_id = me AND user_unread > 0;
  IF public.has_role(me, 'admin') THEN
    UPDATE public.chat_threads SET office_unread = 0 WHERE id = _thread AND user_id <> me AND office_unread > 0;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.chat_send(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.chat_office_reply(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.chat_mark_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_send(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.chat_office_reply(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.chat_mark_read(uuid) TO authenticated, service_role;

-- New messages reach open screens at once.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_messages') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_threads') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_threads;
    END IF;
  END IF;
END $$;

-- WhatsApp invoice: once per order automatically, and the shared-link record.
ALTER TABLE public.order_customer_messages DROP CONSTRAINT IF EXISTS order_customer_messages_kind_check;
ALTER TABLE public.order_customer_messages ADD CONSTRAINT order_customer_messages_kind_check
  CHECK (kind IN ('invoice_email', 'confirm_sms', 'delivered_sms', 'invoice_whatsapp', 'invoice_whatsapp_share'));

INSERT INTO public.settings (key, value, is_public)
VALUES ('whatsapp_invoice', '{"auto": false, "templateName": "grain_bazar_invoice", "templateLanguage": "en", "since": ""}'::jsonb, false)
ON CONFLICT (key) DO NOTHING;

COMMIT;
NOTIFY pgrst, 'reload schema';
