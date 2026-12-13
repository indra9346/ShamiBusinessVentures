-- End chat (client, 13 Dec 2026: "There is no option to end chat").
--
-- The person (customer, guest, channel partner or godown staff) or head office can end the conversation. Ending adds a
-- small note to the conversation ("Chat ended by customer") and stamps the conversation; the next message starts a new
-- chat in the same conversation, so nothing is lost and head office keeps the whole history. chat_end is the only way:
-- nobody writes the tables directly.
--
-- Only adds (and widens one check). Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_sender_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_sender_check CHECK (sender IN ('user', 'office', 'system'));

ALTER TABLE public.chat_threads ADD COLUMN IF NOT EXISTS ended_at timestamptz;
ALTER TABLE public.chat_threads ADD COLUMN IF NOT EXISTS ended_by text;
ALTER TABLE public.chat_threads DROP CONSTRAINT IF EXISTS chat_threads_ended_by_check;
ALTER TABLE public.chat_threads ADD CONSTRAINT chat_threads_ended_by_check CHECK (ended_by IS NULL OR ended_by IN ('user', 'office'));

/**
 * Ends a conversation. Without _thread (or with one's own): the person ends their own chat. With another conversation's
 * id: head office ends it (admins only). Ending a chat that is already ended does nothing. Returns the note added, or
 * {"ended": false} when there was nothing to end.
 */
CREATE OR REPLACE FUNCTION public.chat_end(_thread uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  me uuid := auth.uid();
  t public.chat_threads%ROWTYPE;
  by_ text;
  note text;
  m public.chat_messages%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in to chat with us'; END IF;
  IF _thread IS NULL THEN
    SELECT * INTO t FROM public.chat_threads WHERE user_id = me FOR UPDATE;
  ELSE
    SELECT * INTO t FROM public.chat_threads WHERE id = _thread FOR UPDATE;
  END IF;
  IF NOT FOUND THEN
    IF _thread IS NULL THEN RETURN jsonb_build_object('ended', false); END IF;
    RAISE EXCEPTION 'Chat not found';
  END IF;

  IF t.user_id = me THEN
    by_ := 'user';
    note := CASE t.who WHEN 'partner' THEN 'Chat ended by channel partner' WHEN 'staff' THEN 'Chat ended by godown staff' ELSE 'Chat ended by customer' END;
  ELSIF public.has_role(me, 'admin') THEN
    by_ := 'office';
    note := 'Chat ended by head office';
  ELSE
    RAISE EXCEPTION 'Chat not found';
  END IF;

  -- Already ended and nobody wrote since: nothing to do.
  IF t.ended_at IS NOT NULL AND t.ended_at >= t.last_message_at THEN
    RETURN jsonb_build_object('ended', false, 'thread_id', t.id);
  END IF;
  -- Nothing written yet: there is no chat to end.
  IF NOT EXISTS (SELECT 1 FROM public.chat_messages WHERE thread_id = t.id AND sender <> 'system') THEN
    RETURN jsonb_build_object('ended', false, 'thread_id', t.id);
  END IF;

  INSERT INTO public.chat_messages (thread_id, sender, sender_id, sender_name, body)
  VALUES (t.id, 'system', me, '', note) RETURNING * INTO m;
  -- The person who ends it has read everything; head office keeps its count when the person ends it (their last
  -- question may still deserve an answer or a call).
  UPDATE public.chat_threads
     SET ended_at = m.created_at, ended_by = by_,
         user_unread = CASE WHEN by_ = 'user' THEN 0 ELSE user_unread END,
         office_unread = CASE WHEN by_ = 'office' THEN 0 ELSE office_unread END
   WHERE id = t.id;
  RETURN jsonb_build_object('ended', true, 'thread_id', t.id, 'id', m.id, 'created_at', m.created_at, 'body', note, 'by', by_);
END;
$function$;

REVOKE ALL ON FUNCTION public.chat_end(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_end(uuid) TO authenticated, service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
