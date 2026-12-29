BEGIN;

-- A suggestion does not reserve a place or move any credits. Keep the
-- reference even after the host cancels and the waiting table is deleted.
CREATE TABLE private.table_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  game_id uuid NOT NULL,
  stake numeric(10,2) NOT NULL,
  offered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision text CHECK (decision IN ('accepted','declined','expired','unavailable')),
  decided_at timestamptz
);
ALTER TABLE private.table_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.table_offers FROM PUBLIC,anon,authenticated;
CREATE UNIQUE INDEX one_pending_offer ON private.table_offers(user_id) WHERE decision IS NULL;
CREATE INDEX table_offers_history ON private.table_offers(user_id,offered_at DESC);

-- Record actual seats for host, invitation, manual and random selections.
CREATE FUNCTION private.record_seat() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
  VALUES (NEW.user_id,'demo_seat_taken','game',NEW.game_id,
    jsonb_build_object('position',NEW.position,'team',NEW.team));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.record_seat() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER record_seat AFTER INSERT ON public.game_players
  FOR EACH ROW EXECUTE FUNCTION private.record_seat();

CREATE FUNCTION dashboard_internal.random_table(p_offer uuid,p_accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  offer private.table_offers;
  candidate public.games;
  choice text;
  result jsonb;
  occupied integer;
  moment timestamptz;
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
      SELECT * INTO candidate FROM public.games WHERE id=offer.game_id FOR UPDATE;
    ELSE
      SELECT * INTO candidate FROM public.games WHERE id=offer.game_id;
    END IF;
    IF clock_timestamp()>=offer.offered_at+interval '60 seconds' THEN choice:='expired';
    ELSIF p_accept=false THEN choice:='declined';
    ELSIF candidate.status IS DISTINCT FROM 'waiting' OR candidate.stake<>offer.stake THEN choice:='unavailable';
    ELSIF p_accept THEN
      result:=public.process_join_game(actor,offer.game_id,NULL);
      IF (result->>'success') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Entrada recusada'; END IF;
      choice:='accepted';
    END IF;
    IF choice IS NOT NULL THEN
      UPDATE private.table_offers SET decision=choice,decided_at=clock_timestamp() WHERE id=offer.id;
      INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
        VALUES(actor,'demo_random_table_decision','game',offer.game_id,
          jsonb_build_object('offer',offer.id,'decision',choice));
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
    INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
      VALUES(actor,'demo_random_table_offer','game',offer.game_id,
        jsonb_build_object('offer',offer.id,'stake',offer.stake,'expires_at',offer.offered_at+interval '60 seconds'));
  END IF;
  SELECT count(*) INTO occupied FROM public.game_players WHERE game_id=offer.game_id;
  RETURN jsonb_build_object('state','offered','id',offer.id,'stake',offer.stake,
    'host',(SELECT username FROM public.profiles WHERE id=candidate.host_id),
    'occupied',occupied,'server_now',clock_timestamp(),'expires_at',offer.offered_at+interval '60 seconds');
END $$;
CREATE FUNCTION public.random_table(p_offer uuid DEFAULT NULL,p_accept boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.random_table(p_offer,p_accept)
$$;
REVOKE ALL ON FUNCTION dashboard_internal.random_table(uuid,boolean),public.random_table(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION dashboard_internal.random_table(uuid,boolean),public.random_table(uuid,boolean) TO authenticated;
COMMIT;
