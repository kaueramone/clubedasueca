BEGIN;

-- Realtime still needs SELECT under the existing participant-only policy.
-- Status, teams and both timestamps are now written only by the two RPCs.
REVOKE ALL ON public.table_invites FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.table_invites TO authenticated;
DROP POLICY IF EXISTS table_invites_insert ON public.table_invites;
DROP POLICY IF EXISTS table_invites_update ON public.table_invites;

CREATE FUNCTION dashboard_internal.send_table_invite(p_game_id uuid,p_to_user_id uuid,p_team text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  sent_at timestamptz;
  invitation public.table_invites;
BEGIN
  IF actor IS NULL OR actor=p_to_user_id OR p_team NOT IN ('A','B') OR NOT EXISTS (
    SELECT FROM public.friendships WHERE status='accepted' AND
      ((user1_id=actor AND user2_id=p_to_user_id) OR (user2_id=actor AND user1_id=p_to_user_id))
  ) THEN RAISE EXCEPTION 'Convite inválido' USING ERRCODE='42501'; END IF;
  -- Acquire profile locks before the table. The recipient FK must not
  -- compete with the eligibility lock taken when accepting an invitation.
  PERFORM 1 FROM public.profiles WHERE id IN (actor,p_to_user_id) ORDER BY id FOR UPDATE;
  PERFORM private.require_player(actor);
  PERFORM private.require_beta();
  PERFORM 1 FROM public.games WHERE id=p_game_id AND host_id=actor AND status='waiting' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Só o anfitrião de uma mesa aberta pode convidar'; END IF;
  IF EXISTS(SELECT FROM public.game_players WHERE game_id=p_game_id AND user_id=p_to_user_id)
    THEN RAISE EXCEPTION 'O jogador já está na mesa'; END IF;

  -- Rotate the ID on resend. An older tap can never accept a replacement,
  -- even when the new invitation names a different team at the same table.
  DELETE FROM public.table_invites WHERE game_id=p_game_id AND to_user_id=p_to_user_id;
  sent_at:=clock_timestamp();
  INSERT INTO public.table_invites(game_id,from_user_id,to_user_id,team,created_at,expires_at)
    VALUES (p_game_id,actor,p_to_user_id,p_team,sent_at,sent_at+interval '5 minutes')
    RETURNING * INTO invitation;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(actor,'demo_invite_sent','game',p_game_id,
      jsonb_build_object('invite',invitation.id,'team',p_team,'expires_at',invitation.expires_at));
  RETURN jsonb_build_object('id',invitation.id,'expires_at',invitation.expires_at);
END $$;

CREATE FUNCTION dashboard_internal.respond_table_invite(p_invite_id uuid,p_accept boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  game_id_to_lock uuid;
  candidate public.games;
  invitation public.table_invites;
  result jsonb;
  decision text;
  balance_now numeric;
BEGIN
  IF actor IS NULL OR p_accept IS NULL THEN RAISE EXCEPTION 'Pedido inválido' USING ERRCODE='42501'; END IF;
  SELECT game_id INTO game_id_to_lock FROM public.table_invites WHERE id=p_invite_id AND to_user_id=actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'Convite inválido' USING ERRCODE='42501'; END IF;
  IF p_accept THEN
    PERFORM private.require_player(actor);
    PERFORM private.require_beta();
  END IF;
  -- Same ordering as creation and cancellation. Re-read the invite after
  -- waiting for the game lock in case it was replaced or already consumed.
  SELECT * INTO candidate FROM public.games WHERE id=game_id_to_lock FOR UPDATE;
  SELECT * INTO invitation FROM public.table_invites WHERE id=p_invite_id AND to_user_id=actor FOR UPDATE;
  IF NOT FOUND OR candidate.host_id IS DISTINCT FROM invitation.from_user_id
    THEN RAISE EXCEPTION 'Convite inválido' USING ERRCODE='42501'; END IF;
  IF invitation.status <> 'pending' THEN
    RETURN jsonb_build_object('state',invitation.status,'game_id',invitation.game_id);
  END IF;
  IF p_accept THEN
    SELECT balance INTO balance_now FROM public.wallets WHERE user_id=actor FOR UPDATE;
  END IF;
  -- Evaluate after potentially blocking locks, never using the transaction
  -- start time. Cap legacy application-generated dates at the same 5 minutes.
  IF clock_timestamp()>=least(invitation.expires_at,invitation.created_at+interval '5 minutes')
    THEN decision:='expired';
  ELSIF NOT p_accept THEN decision:='declined';
  ELSIF candidate.status IS DISTINCT FROM 'waiting' THEN decision:='expired';
  ELSIF balance_now<candidate.stake THEN
    RETURN jsonb_build_object('state','insufficient','required',candidate.stake,'balance',balance_now);
  ELSE
    result:=public.process_join_game(actor,invitation.game_id,invitation.team);
    IF (result->>'success') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Entrada recusada'; END IF;
    decision:='accepted';
  END IF;
  UPDATE public.table_invites SET status=decision WHERE id=p_invite_id;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(actor,'demo_invite_decision','game',invitation.game_id,
      jsonb_build_object('invite',p_invite_id,'decision',decision,'team',invitation.team));
  RETURN jsonb_build_object('state',decision,'game_id',invitation.game_id);
END $$;

CREATE FUNCTION public.send_table_invite(p_game_id uuid,p_to_user_id uuid,p_team text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.send_table_invite(p_game_id,p_to_user_id,p_team)
$$;
CREATE FUNCTION public.respond_table_invite(p_invite_id uuid,p_accept boolean)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.respond_table_invite(p_invite_id,p_accept)
$$;

-- One bounded, RLS-filtered snapshot also recovers INSERTs missed offline.
CREATE FUNCTION public.pending_table_invites() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('server_now',clock_timestamp(),'invites',coalesce(jsonb_agg(q ORDER BY q.expires_at DESC),'[]'::jsonb))
  FROM (
    SELECT i.id,i.team,g.stake,p.username AS from_username,p.avatar_url AS from_avatar,
      least(i.expires_at,i.created_at+interval '5 minutes') AS expires_at
    FROM public.table_invites i
    JOIN public.games g ON g.id=i.game_id AND g.host_id=i.from_user_id AND g.status='waiting'
    JOIN public.public_profiles p ON p.id=i.from_user_id
    WHERE i.to_user_id=(SELECT auth.uid()) AND i.status='pending'
      AND least(i.expires_at,i.created_at+interval '5 minutes')>statement_timestamp()
      AND NOT EXISTS (SELECT FROM public.game_players gp WHERE gp.game_id=i.game_id AND gp.user_id=i.to_user_id)
    ORDER BY expires_at DESC LIMIT 20
  ) q
$$;
REVOKE ALL ON FUNCTION dashboard_internal.send_table_invite(uuid,uuid,text),
  dashboard_internal.respond_table_invite(uuid,boolean),public.send_table_invite(uuid,uuid,text),
  public.respond_table_invite(uuid,boolean),public.pending_table_invites() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION dashboard_internal.send_table_invite(uuid,uuid,text),
  dashboard_internal.respond_table_invite(uuid,boolean),public.send_table_invite(uuid,uuid,text),
  public.respond_table_invite(uuid,boolean),public.pending_table_invites() TO authenticated;
COMMIT;
