BEGIN;

-- A proposal never reserves a seat. Keep the public random_table signature
-- and all existing grants, but validate admission after wallet contention.
CREATE OR REPLACE FUNCTION dashboard_internal.random_table(p_offer uuid,p_accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  offer private.table_offers;
  candidate public.games;
  choice text;
  result jsonb;
  occupied integer;
  moment timestamptz;
  funds numeric;
BEGIN
  IF actor IS NULL OR (p_offer IS NULL) <> (p_accept IS NULL) THEN
    RAISE EXCEPTION 'Pedido inválido' USING ERRCODE='42501';
  END IF;
  -- The same profile lock serializes eligibility, initial requests, retries
  -- and self-exclusion. Declining a suggestion is always free.
  PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
  IF p_accept IS DISTINCT FROM false THEN
    PERFORM private.require_player(actor); PERFORM private.require_beta();
  END IF;
  SELECT * INTO offer FROM private.table_offers WHERE user_id=actor
    AND ((p_offer IS NULL AND decision IS NULL) OR id=p_offer) FOR UPDATE;
  IF p_offer IS NOT NULL AND offer.id IS NULL THEN
    RAISE EXCEPTION 'Proposta inválida' USING ERRCODE='42501';
  END IF;
  IF offer.decision IS NOT NULL THEN
    RETURN jsonb_build_object('state',offer.decision,'game_id',offer.game_id);
  END IF;
  moment:=clock_timestamp();
  IF offer.id IS NOT NULL THEN
    IF p_accept THEN
      -- Follow process_join_game's profile -> game -> wallet lock order.
      SELECT * INTO candidate FROM public.games WHERE id=offer.game_id FOR UPDATE;
      SELECT balance INTO funds FROM public.wallets WHERE user_id=actor FOR UPDATE;
    ELSE
      SELECT * INTO candidate FROM public.games WHERE id=offer.game_id;
      SELECT balance INTO funds FROM public.wallets WHERE user_id=actor;
    END IF;
    -- The decision instant is sampled after all potentially blocking locks.
    moment:=clock_timestamp();
    IF moment>=offer.offered_at+interval '60 seconds' THEN choice:='expired';
    ELSIF p_accept=false THEN choice:='declined';
    ELSIF candidate.status IS DISTINCT FROM 'waiting' OR candidate.stake<>offer.stake
        OR funds IS NULL OR funds<offer.stake OR EXISTS (
          SELECT FROM public.game_players WHERE game_id=offer.game_id AND user_id=actor
        ) THEN choice:='unavailable';
    ELSIF p_accept THEN
      result:=public.process_join_game(actor,offer.game_id,NULL);
      IF (result->>'success') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Entrada recusada'; END IF;
      choice:='accepted';
    END IF;
    IF choice IS NOT NULL THEN
      UPDATE private.table_offers SET decision=choice,decided_at=moment WHERE id=offer.id;
      INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details,created_at)
        VALUES(actor,'demo_random_table_decision','game',offer.game_id,
          jsonb_build_object('offer',offer.id,'decision',choice,'source','request'),moment);
      IF p_offer IS NOT NULL THEN
        RETURN jsonb_build_object('state',choice,'game_id',offer.game_id);
      END IF;
      offer.id:=NULL;
    END IF;
  END IF;
  IF offer.id IS NULL THEN
    IF (SELECT count(*) FROM private.table_offers WHERE user_id=actor
      AND offered_at>moment-interval '1 minute')>=10 THEN RETURN jsonb_build_object('state','limited'); END IF;
    -- Across all pages. Selection is independent of skill, prior results and the card RNG.
    SELECT g.* INTO candidate FROM public.games g
      WHERE g.status='waiting' AND g.host_id<>actor
        AND g.stake<=(SELECT balance FROM public.wallets WHERE user_id=actor)
        AND NOT EXISTS (SELECT 1 FROM public.game_players WHERE game_id=g.id AND user_id=actor)
        AND (SELECT count(*) FROM public.game_players WHERE game_id=g.id)<4
      ORDER BY gen_random_uuid() LIMIT 1;
    IF candidate.id IS NULL THEN RETURN jsonb_build_object('state','empty'); END IF;
    INSERT INTO private.table_offers(user_id,game_id,stake)
      VALUES(actor,candidate.id,candidate.stake) RETURNING * INTO offer;
    INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details,created_at)
      VALUES(actor,'demo_random_table_offer','game',offer.game_id,
        jsonb_build_object('offer',offer.id,'stake',offer.stake,'expires_at',offer.offered_at+interval '60 seconds'),offer.offered_at);
  END IF;
  SELECT count(*) INTO occupied FROM public.game_players WHERE game_id=offer.game_id;
  RETURN jsonb_build_object('state','offered','id',offer.id,'stake',offer.stake,
    'host',(SELECT username FROM public.profiles WHERE id=candidate.host_id),
    'occupied',occupied,'server_now',clock_timestamp(),'expires_at',offer.offered_at+interval '60 seconds');
END $$;

CREATE INDEX table_offers_due ON private.table_offers(offered_at,id) WHERE decision IS NULL;

-- Take a compatible lock on the account before the proposal. This prevents
-- waiting for the actor FK on the audit row while an answer waits on us.
CREATE FUNCTION dashboard_internal.expire_table_offers() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  cutoff timestamptz := clock_timestamp()-interval '60 seconds';
  expired integer;
BEGIN
  WITH due AS MATERIALIZED (
    SELECT o.id FROM private.table_offers o JOIN public.profiles p ON p.id=o.user_id
    WHERE o.decision IS NULL AND o.offered_at<=cutoff
    ORDER BY o.offered_at,o.id LIMIT 200
    FOR UPDATE OF p,o SKIP LOCKED
  ), closed AS (
    UPDATE private.table_offers o SET decision='expired',decided_at=clock_timestamp()
      FROM due WHERE o.id=due.id AND o.decision IS NULL AND o.offered_at<=cutoff
      RETURNING o.id,o.user_id,o.game_id,o.decided_at
  )
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details,created_at)
    SELECT user_id,'demo_random_table_decision','game',game_id,
      jsonb_build_object('offer',id,'decision','expired','source','watchdog'),decided_at
    FROM closed;
  GET DIAGNOSTICS expired = ROW_COUNT;
  RETURN expired;
END $$;
REVOKE ALL ON FUNCTION dashboard_internal.expire_table_offers() FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA dashboard_internal TO service_role;
GRANT EXECUTE ON FUNCTION dashboard_internal.expire_table_offers() TO service_role;

CREATE OR REPLACE FUNCTION public.process_expired_turns(p_before timestamptz DEFAULT NULL,
  p_after_time timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  cutoff timestamptz := least(p_before,clock_timestamp()-interval '30 seconds');
  g record; processed integer := 0; failed integer := 0; result jsonb;
  last_id uuid; last_start timestamptz;
  expired_offers integer := 0; offer_errors integer := 0;
BEGIN
  -- Only once per sweep, independent of turn pagination. An offer failure
  -- is reported to the existing scheduler without rolling back valid plays.
  IF p_after_time IS NULL AND p_after_id IS NULL THEN
    BEGIN
      expired_offers:=dashboard_internal.expire_table_offers();
    EXCEPTION WHEN OTHERS THEN
      offer_errors:=1;
      RAISE WARNING 'Watchdog offer expiry failed (%)',SQLSTATE;
    END;
  END IF;
  FOR g IN
    SELECT id,turn_started_at FROM public.games
    WHERE status='playing' AND turn_started_at<=cutoff
      AND (p_after_time IS NULL OR (turn_started_at,id)>(p_after_time,p_after_id))
    ORDER BY turn_started_at,id LIMIT 20 FOR UPDATE SKIP LOCKED
  LOOP
    last_id:=g.id; last_start:=g.turn_started_at;
    BEGIN
      result:=public.process_turn_timeout(g.id);
      IF result->>'success'='true' THEN processed:=processed+1;
      ELSE failed:=failed+1; END IF;
    EXCEPTION WHEN OTHERS THEN
      failed:=failed+1;
      RAISE WARNING 'Watchdog game % failed (%)',g.id,SQLSTATE;
    END;
  END LOOP;
  RETURN jsonb_build_object('processed',processed,'failed',failed+offer_errors,
    'expired_offers',expired_offers,'before',cutoff,
    'after_time',last_start,'after_id',last_id,'more',processed+failed=20);
END $$;
REVOKE ALL ON FUNCTION public.process_expired_turns(timestamptz,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_expired_turns(timestamptz,timestamptz,uuid) TO service_role;

COMMIT;
