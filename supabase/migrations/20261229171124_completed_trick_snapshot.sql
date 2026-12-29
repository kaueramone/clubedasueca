BEGIN;
-- Include the most recent complete trick in the same authorised snapshot.
CREATE OR REPLACE FUNCTION public.get_table_state(p_game_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.games; players jsonb; cards jsonb; previous_cards jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado' USING ERRCODE='42501'; END IF;
  -- SHARE lock gives one consistent game/hand/moves snapshot against the playing transaction.
  SELECT * INTO g FROM public.games WHERE id=p_game_id FOR SHARE;
  IF g.id IS NULL THEN RAISE EXCEPTION 'Mesa já não existe' USING ERRCODE='P0002'; END IF;
  IF g.status<>'waiting' AND NOT public.is_game_participant(p_game_id,auth.uid()) THEN
    RAISE EXCEPTION 'Acesso à mesa recusado' USING ERRCODE='42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',gp.id,'game_id',gp.game_id,'user_id',gp.user_id,'position',gp.position,'team',gp.team,
    'hand_count',coalesce(jsonb_array_length(gp.hand),0),'card_count',coalesce(jsonb_array_length(gp.hand),0),
    'hand',CASE WHEN gp.user_id=auth.uid() THEN coalesce(gp.hand,'[]'::jsonb) ELSE '[]'::jsonb END,
    'profiles',jsonb_build_object('username',pr.username,'avatar_url',pr.avatar_url)) ORDER BY gp.position),'[]'::jsonb)
    INTO players FROM public.game_players gp JOIN public.profiles pr ON pr.id=gp.user_id WHERE gp.game_id=p_game_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('player_id',m.player_id,'card',m.card,'position',gp.position) ORDER BY m.played_at),'[]'::jsonb)
    INTO cards FROM public.game_moves m JOIN public.game_players gp ON gp.game_id=m.game_id AND gp.user_id=m.player_id
    WHERE m.game_id=p_game_id AND m.round_number=g.current_round AND m.trick_number=g.current_trick;
  SELECT coalesce(jsonb_agg(jsonb_build_object('player_id',m.player_id,'card',m.card,'position',gp.position) ORDER BY m.played_at),'[]'::jsonb)
    INTO previous_cards FROM public.game_moves m JOIN public.game_players gp ON gp.game_id=m.game_id AND gp.user_id=m.player_id
    WHERE m.game_id=p_game_id AND m.round_number=g.current_round
      AND m.trick_number=CASE WHEN g.status='finished' THEN 10 ELSE g.current_trick-1 END;
  IF jsonb_array_length(previous_cards)<>4 THEN previous_cards:='[]'::jsonb; END IF;
  RETURN jsonb_build_object('game',to_jsonb(g)||jsonb_build_object('server_now',clock_timestamp(),'turn_deadline',g.turn_started_at+interval '30 seconds','current_trick_cards',cards,'previous_trick_cards',previous_cards),'players',players);
END $$;
COMMIT;
