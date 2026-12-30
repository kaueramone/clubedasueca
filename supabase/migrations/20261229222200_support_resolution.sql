BEGIN;

-- Resolve only once the assigned reviewer has answered the latest player
-- message. The owning RPC holds the conversation lock, as does each reply.
CREATE FUNCTION private.require_game_reply() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.agent_id IS NULL OR NEW.agent_id IS DISTINCT FROM auth.uid() OR
     NEW.agent_id=NEW.user_id OR NOT public.is_admin() OR NOT EXISTS (
       SELECT FROM public.live_messages r
       WHERE r.conversation_id=NEW.id AND r.sender_id=NEW.agent_id
         AND NOT r.is_bot AND r.message ~ '[^[:space:]]'
         AND r.created_at > (SELECT max(q.created_at) FROM public.live_messages q
           WHERE q.conversation_id=NEW.id AND q.sender_id=NEW.user_id AND NOT q.is_bot)
     ) THEN
    RAISE EXCEPTION 'Responda ao jogador antes de encerrar a denúncia.' USING ERRCODE='P7102';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.require_game_reply() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER require_game_reply BEFORE UPDATE OF status ON public.live_conversations
  FOR EACH ROW WHEN (NEW.game_id IS NOT NULL AND NEW.status='resolved' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION private.require_game_reply();

COMMIT;
