BEGIN;

-- A manual request that survived an outage can arrive on the same player's
-- NEXT turn, when the requested card might still be legal. Compare the exact
-- database timestamp while holding the same row lock as the timeout handler.
CREATE FUNCTION dashboard_internal.process_play_card(
  p_game_id uuid, p_card text, p_acting_user_id uuid, p_expected_turn timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE started_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_acting_user_id
     OR NOT public.is_game_participant(p_game_id,p_acting_user_id) THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE='42501';
  END IF;
  -- Preserve the existing profile-before-game order used by eligibility
  -- checks, self-exclusion, manual play and the authenticated timeout RPC.
  PERFORM private.require_player(p_acting_user_id);
  SELECT g.turn_started_at INTO started_at FROM public.games g
    WHERE g.id=p_game_id AND g.status='playing' FOR UPDATE;
  IF started_at IS NULL OR started_at IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('error','O turno mudou. Confirma a jogada na mesa atual.');
  END IF;
  -- Retain the single existing deadline check, rules engine and settlement.
  RETURN public.process_play_card(p_game_id,p_card,p_acting_user_id);
END $$;

CREATE FUNCTION public.process_play_card(
  p_game_id uuid, p_card text, p_acting_user_id uuid, p_expected_turn timestamptz
) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.process_play_card(p_game_id,p_card,p_acting_user_id,p_expected_turn)
$$;

REVOKE ALL ON FUNCTION public.process_play_card(uuid,text,uuid),
  public.process_play_card(uuid,text,uuid,timestamptz),
  dashboard_internal.process_play_card(uuid,text,uuid,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_play_card(uuid,text,uuid,timestamptz),
  dashboard_internal.process_play_card(uuid,text,uuid,timestamptz) TO authenticated;

COMMIT;
