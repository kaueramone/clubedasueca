BEGIN;

-- Keep the existing single transition to playing. Validate the complete
-- ordered output before the first hand is written. Never retry a failed draw.
CREATE OR REPLACE FUNCTION public.deal_cards_for_game(p_game_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE deck text[]; players uuid[]; i integer; g public.games;
BEGIN
  SELECT * INTO g FROM public.games WHERE id=p_game_id FOR UPDATE;
  IF g.id IS NULL OR g.status IS DISTINCT FROM 'waiting' OR g.trump_suit IS NOT NULL OR g.trump_card IS NOT NULL OR EXISTS(SELECT 1 FROM public.game_moves WHERE game_id=p_game_id)
    OR EXISTS(SELECT 1 FROM public.game_players WHERE game_id=p_game_id AND coalesce(jsonb_array_length(hand),0)>0) THEN
    RAISE EXCEPTION 'Distribuição já efetuada ou estado inválido';
  END IF;
  SELECT array_agg(id ORDER BY position) INTO players FROM public.game_players WHERE game_id=p_game_id;
  IF array_length(players,1) IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'São necessários quatro jogadores'; END IF;

  BEGIN
    deck := private.secure_sueca_deck();
  EXCEPTION WHEN OTHERS THEN
    -- Do not relay underlying generator details to the joining player.
    RAISE EXCEPTION 'Distribuição indisponível. A entrada foi cancelada.' USING ERRCODE='55000';
  END;
  IF array_ndims(deck) IS DISTINCT FROM 1 OR array_lower(deck,1) IS DISTINCT FROM 1
     OR array_upper(deck,1) IS DISTINCT FROM 40 THEN
    RAISE EXCEPTION 'Baralho inválido. A entrada foi cancelada.' USING ERRCODE='2202E';
  END IF;
  -- Forty positions and all forty required faces imply no duplicates, null
  -- elements or unknown values. Compare byte-exact names without reordering.
  IF EXISTS (
    SELECT (suit || '-' || rank) COLLATE "C"
    FROM unnest(ARRAY['hearts','diamonds','clubs','spades']) AS suits(suit)
    CROSS JOIN unnest(ARRAY['2','3','4','5','6','Q','J','K','7','A']) AS ranks(rank)
    EXCEPT SELECT unnest(deck) COLLATE "C"
  ) THEN
    RAISE EXCEPTION 'Baralho inválido. A entrada foi cancelada.' USING ERRCODE='22023';
  END IF;

  FOR i IN 0..3 LOOP
    UPDATE public.game_players SET hand=to_jsonb(deck[(i*10+1):(i*10+10)]) WHERE id=players[i+1];
  END LOOP;
  UPDATE public.games SET status='playing', updated_at=clock_timestamp(),
    trump_suit=public.card_suit(deck[10]),trump_card=deck[10],current_turn=1,current_trick=1,current_round=1,score_a=0,score_b=0,turn_started_at=clock_timestamp() WHERE id=p_game_id;
END $$;

-- Preserve owner and grants on replacement, including the internal-only boundary.
REVOKE ALL ON FUNCTION public.deal_cards_for_game(uuid) FROM PUBLIC, anon, authenticated;
COMMIT;
