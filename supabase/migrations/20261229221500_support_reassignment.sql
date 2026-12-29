BEGIN;

-- A free-text subject is never proof of participation. Keep existing general
-- tickets and the two-argument API unchanged, with a nullable structured link.
ALTER TABLE public.live_conversations ADD COLUMN game_id uuid REFERENCES public.games(id);
CREATE INDEX live_conversations_by_game ON public.live_conversations(game_id) WHERE game_id IS NOT NULL;

CREATE FUNCTION dashboard_internal.create_game_support_ticket(p_game_id uuid,p_subject text,p_message text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); ticket uuid;
BEGIN
  IF actor IS NULL OR NOT EXISTS (
    SELECT FROM public.games g JOIN public.game_players gp ON gp.game_id=g.id
    WHERE g.id=p_game_id AND g.status IN ('playing','finished') AND gp.user_id=actor
  ) THEN RAISE EXCEPTION 'Mesa indisponível' USING ERRCODE='42501'; END IF;
  -- Preserve the existing rate limit, support during self-exclusion and
  -- atomic first message. A waiting game may still be cancelled and deleted.
  ticket:=public.create_support_ticket(p_subject,p_message);
  UPDATE public.live_conversations SET game_id=p_game_id WHERE id=ticket;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(actor,'support_game_linked','support_ticket',ticket,jsonb_build_object('game_id',p_game_id));
  RETURN ticket;
END $$;

CREATE FUNCTION public.create_game_support_ticket(p_game_id uuid,p_subject text,p_message text)
RETURNS uuid LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.create_game_support_ticket(p_game_id,p_subject,p_message)
$$;
REVOKE ALL ON FUNCTION dashboard_internal.create_game_support_ticket(uuid,text,text),
  public.create_game_support_ticket(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION dashboard_internal.create_game_support_ticket(uuid,text,text),
  public.create_game_support_ticket(uuid,text,text) TO authenticated;

-- Called only by the two existing privileged RPCs. Serialize the ticket first,
-- then hold the relevant profile rows against concurrent changes of access.
-- Recheck authorization after waiting. Reading a stale JWT is not sufficient.
CREATE FUNCTION private.lock_support_ticket(p_ticket uuid,p_admin_required boolean)
RETURNS public.live_conversations LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); c public.live_conversations;
BEGIN
  IF actor IS NULL OR (p_admin_required AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501';
  END IF;
  SELECT * INTO c FROM public.live_conversations
    WHERE id=p_ticket AND (user_id=actor OR public.is_admin()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.profiles WHERE id IN (actor,c.agent_id) ORDER BY id FOR SHARE;
  IF NOT EXISTS (SELECT FROM public.profiles WHERE id=actor AND NOT coalesce(is_banned,false))
    OR ((p_admin_required OR actor<>c.user_id) AND NOT public.is_admin())
    OR (p_admin_required AND actor=c.user_id) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501';
  END IF;
  RETURN c;
END $$;
REVOKE ALL ON FUNCTION private.lock_support_ticket(uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.set_support_ticket_status(p_conversation_id uuid,p_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  c public.live_conversations;
  former_agent uuid;
  former_status public.conversation_status;
  next_status public.conversation_status;
  reason text;
  label text;
BEGIN
  c:=private.lock_support_ticket(p_conversation_id,true);
  IF p_status IS NULL OR p_status NOT IN ('waiting_agent','active','resolved') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;
  former_agent:=c.agent_id;
  former_status:=c.status;
  next_status:=p_status::public.conversation_status;
  IF former_agent IS NOT NULL AND former_agent<>actor THEN
    -- Explicit claim only. A timeout, absence or lower session AAL alone
    -- cannot remove an active administrator from an assigned conversation.
    SELECT CASE WHEN coalesce(is_banned,false) THEN 'blocked'
                WHEN role IS DISTINCT FROM 'admin' THEN 'role_revoked' END
      INTO reason FROM public.profiles WHERE id=former_agent;
    IF next_status<>'active' OR reason IS NULL THEN
      RAISE EXCEPTION 'Ticket assigned to another agent' USING ERRCODE='42501';
    END IF;
  END IF;
  IF former_status IS DISTINCT FROM next_status OR
      (next_status='active' AND former_agent IS DISTINCT FROM actor) THEN
    UPDATE public.live_conversations SET status=next_status,
      agent_id=CASE WHEN next_status='active' THEN actor ELSE agent_id END,
      resolved_at=CASE WHEN next_status='resolved' THEN clock_timestamp() ELSE NULL END,
      updated_at=clock_timestamp()
      WHERE id=c.id RETURNING * INTO c;
    INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES (actor,CASE WHEN reason IS NOT NULL THEN 'support_reassigned' ELSE 'support_status' END,
      'support_ticket',c.id,jsonb_build_object('game_id',c.game_id,'previous_agent',former_agent,
      'new_agent',c.agent_id,'previous_status',former_status,'new_status',c.status,
      'reason',reason,'aal',auth.jwt()->>'aal'));
    label:=CASE WHEN reason IS NOT NULL THEN 'O pedido foi atribuído a outro responsável.'
      WHEN next_status='waiting_agent' THEN 'O pedido está em espera.'
      WHEN next_status='active' THEN 'O pedido está em resolução.'
      ELSE 'O pedido foi resolvido.' END;
    INSERT INTO public.live_messages(conversation_id,is_bot,message,created_at)
      VALUES(c.id,true,label||' Pode continuar a enviar mensagens.',clock_timestamp());
  END IF;
  RETURN jsonb_build_object('id',c.id,'status',c.status,'agent_id',c.agent_id,
    'resolved_at',c.resolved_at,'updated_at',c.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.append_support_message(p_conversation_id uuid,p_message text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid(); c public.live_conversations; agent_reply boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(actor::text));
  c:=private.lock_support_ticket(p_conversation_id,false);
  agent_reply:=actor<>c.user_id;
  IF agent_reply AND c.agent_id IS NOT NULL AND c.agent_id<>actor THEN
    RAISE EXCEPTION 'Ticket assigned to another agent' USING ERRCODE='42501';
  END IF;
  IF p_message IS NULL OR length(trim(p_message)) NOT BETWEEN 1 AND 4000 THEN RAISE EXCEPTION 'Invalid message'; END IF;
  IF (SELECT count(*) FROM public.live_messages WHERE sender_id=actor AND created_at>now()-interval '1 minute')>=30 THEN
    RAISE EXCEPTION 'Message rate limit';
  END IF;
  INSERT INTO public.live_messages(conversation_id,sender_id,is_bot,message,created_at)
    VALUES(c.id,actor,false,trim(p_message),clock_timestamp());
  UPDATE public.live_conversations SET updated_at=clock_timestamp(),
    agent_id=CASE WHEN agent_reply THEN actor ELSE agent_id END,
    status=CASE WHEN agent_reply THEN 'active'::public.conversation_status ELSE 'waiting_agent'::public.conversation_status END,
    resolved_at=NULL WHERE id=c.id;
END $$;
REVOKE ALL ON FUNCTION public.set_support_ticket_status(uuid,text),
  public.append_support_message(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_support_ticket_status(uuid,text),
  public.append_support_message(uuid,text) TO authenticated;

COMMIT;
