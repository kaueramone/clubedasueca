-- Apply as one transaction after 20261230102254. The admission migration calls
-- private.assert_player_limits from BEFORE INSERT on game_players.
SET LOCAL lock_timeout = '2s';

CREATE TABLE private.player_limits (
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text CHECK (kind IN ('stake','loss','minutes')),
  active numeric NOT NULL,
  requested numeric,
  effective_at timestamptz,
  revision integer NOT NULL CHECK (revision>0),
  PRIMARY KEY (user_id,kind),
  CHECK (active>=0 AND active<=CASE WHEN kind='minutes' THEN 1440 ELSE 100000 END),
  CHECK ((requested IS NULL)=(effective_at IS NULL)),
  CHECK (requested IS NULL OR (requested>active AND requested<=CASE WHEN kind='minutes' THEN 1440 ELSE 100000 END))
);

-- A waiting seat can disappear on leave, cancellation or expiry. Keep elapsed
-- time independently of the seat. A new reservation always has a new seat id.
CREATE TABLE private.player_limit_seats (
  seat_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  game_id uuid NOT NULL,
  entered_at timestamptz NOT NULL,
  ended_at timestamptz,
  stake numeric(10,2) NOT NULL,
  loss numeric(10,2) NOT NULL,
  CHECK (loss>=0 AND loss<=stake)
);
CREATE INDEX player_limit_recent ON private.player_limit_seats(user_id,ended_at);
CREATE INDEX player_limit_open ON private.player_limit_seats(game_id) WHERE ended_at IS NULL;
CREATE INDEX player_limit_bets ON public.transactions(wallet_id,created_at) WHERE type='bet';
ALTER TABLE private.player_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.player_limit_seats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.player_limits,private.player_limit_seats FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY no_browser_limits ON private.player_limits AS RESTRICTIVE
  FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);
CREATE POLICY no_browser_limit_seats ON private.player_limit_seats AS RESTRICTIVE
  FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);

-- A stake is fully at risk until refunded or settled. Winners receive more
-- than their stake and draws are refunded. Wins never offset other losses.
CREATE FUNCTION private.record_limit_seat() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t timestamptz := clock_timestamp();
BEGIN
  IF TG_TABLE_NAME='games' THEN
    UPDATE private.player_limit_seats s SET ended_at=t,
      loss=CASE WHEN NEW.status='cancelled' OR NEW.winner_team IN ('Draw',p.team) THEN 0 ELSE s.stake END
      FROM public.game_players p
      WHERE s.game_id=NEW.id AND s.ended_at IS NULL AND s.seat_id=p.id;
  ELSIF TG_OP='DELETE' THEN
    UPDATE private.player_limit_seats SET ended_at=t,loss=0 WHERE seat_id=OLD.id AND ended_at IS NULL;
  ELSE
    INSERT INTO private.player_limit_seats(seat_id,user_id,game_id,entered_at,stake,loss)
      SELECT NEW.id,NEW.user_id,NEW.game_id,t,g.stake,g.stake FROM public.games g WHERE g.id=NEW.game_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Mesa indisponível'; END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.record_limit_seat() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER record_limit_seat AFTER INSERT OR DELETE ON public.game_players
  FOR EACH ROW EXECUTE FUNCTION private.record_limit_seat();
CREATE TRIGGER settle_limit_seats AFTER UPDATE OF status ON public.games
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('finished','cancelled'))
  EXECUTE FUNCTION private.record_limit_seat();

-- Only existing and recent seats have a recoverable duration. The transaction
-- ledger still records gross stakes for pre-installation deleted reservations.
INSERT INTO private.player_limit_seats(seat_id,user_id,game_id,entered_at,ended_at,stake,loss)
SELECT p.id,p.user_id,g.id,coalesce(p.created_at,g.created_at,clock_timestamp()),
  CASE WHEN g.status IN ('finished','cancelled') THEN coalesce(r.recorded_at,g.updated_at,clock_timestamp()) END,
  g.stake,CASE WHEN g.status='cancelled' OR (g.status='finished' AND g.winner_team IN ('Draw',p.team)) THEN 0 ELSE g.stake END
FROM public.game_players p JOIN public.games g ON g.id=p.game_id
LEFT JOIN public.game_receipts r ON r.game_id=g.id AND r.user_id=p.user_id
WHERE g.status IN ('waiting','playing') OR coalesce(r.recorded_at,g.updated_at,clock_timestamp())>=clock_timestamp()-interval '24 hours';

CREATE FUNCTION private.player_limit_state(p_user_id uuid,p_at timestamptz)
RETURNS TABLE(kind text,active numeric,requested numeric,effective_at timestamptz,revision integer,used numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH window_start AS (SELECT p_at-interval '24 hours' AS cutoff),
  seats AS (
    SELECT coalesce(sum(s.stake) FILTER (WHERE s.entered_at>w.cutoff),0) AS admissions,
      coalesce(sum(s.loss),0) AS exposure,
      coalesce(sum(greatest(0,extract(epoch FROM
        least(p_at,s.ended_at)-greatest(w.cutoff,s.entered_at)))),0)/60 AS minutes
    FROM private.player_limit_seats s CROSS JOIN window_start w
    WHERE s.user_id=p_user_id AND (s.ended_at IS NULL OR s.ended_at>w.cutoff)
  ), ledger AS (
    SELECT coalesce(sum(-t.amount),0) AS admissions FROM public.wallets b
    JOIN public.transactions t ON t.wallet_id=b.id CROSS JOIN window_start w
    WHERE b.user_id=p_user_id AND t.type='bet' AND t.amount<0 AND t.created_at>w.cutoff
  )
  SELECT d.kind,CASE WHEN l.effective_at<=p_at THEN l.requested ELSE coalesce(l.active,d.ceiling) END,
    CASE WHEN l.effective_at>p_at THEN l.requested END,CASE WHEN l.effective_at>p_at THEN l.effective_at END,
    coalesce(l.revision,0),d.used
  FROM seats s CROSS JOIN ledger b CROSS JOIN LATERAL
    (VALUES ('stake',100000,greatest(s.admissions,b.admissions)),('loss',100000,s.exposure),
      ('minutes',1440,s.minutes)) d(kind,ceiling,used)
  LEFT JOIN private.player_limits l ON l.user_id=p_user_id AND l.kind=d.kind;
$$;
REVOKE ALL ON FUNCTION private.player_limit_state(uuid,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.assert_player_limits(p_user_id uuid,p_stake numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item record; t timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Conta inválida' USING ERRCODE='42501';
  END IF;
  IF p_stake IS NULL OR NOT (p_stake>0 AND p_stake<=100000 AND p_stake=round(p_stake,2)) THEN
    RAISE EXCEPTION 'Entrada inválida' USING ERRCODE='22023';
  END IF;
  -- The same profile lock serialises the settings, self-exclusion and all
  -- admission paths. Read usage and the clock only after any lock wait.
  PERFORM 1 FROM public.profiles WHERE id=p_user_id AND NOT coalesce(is_banned,false) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível' USING ERRCODE='42501'; END IF;
  t:=clock_timestamp();
  IF EXISTS(SELECT FROM private.participation_controls WHERE user_id=p_user_id AND excluded_until>t) THEN
    RAISE EXCEPTION 'Participação em pausa' USING ERRCODE='42501';
  END IF;
  FOR item IN SELECT * FROM private.player_limit_state(p_user_id,t) LOOP
    IF item.kind='minutes' AND item.used>=item.active THEN
      RAISE EXCEPTION 'Limite de tempo atingido' USING ERRCODE='P7112';
    ELSIF item.kind='stake' AND item.used+p_stake>item.active THEN
      RAISE EXCEPTION 'Limite de entradas atingido' USING ERRCODE='P7110';
    ELSIF item.kind='loss' AND item.used+p_stake>item.active THEN
      RAISE EXCEPTION 'Limite de perdas atingido' USING ERRCODE='P7111';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.assert_player_limits(uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION dashboard_internal.get_player_limits() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid:=auth.uid(); t timestamptz:=clock_timestamp(); entries jsonb;
BEGIN
  IF actor IS NULL OR NOT EXISTS(SELECT FROM public.profiles WHERE id=actor) THEN
    RAISE EXCEPTION 'Conta indisponível' USING ERRCODE='42501';
  END IF;
  SELECT jsonb_object_agg(s.kind,to_jsonb(s)-'kind') INTO entries FROM private.player_limit_state(actor,t) s;
  RETURN jsonb_build_object('server_now',t,'limits',entries);
END $$;

CREATE FUNCTION dashboard_internal.set_player_limit(p_kind text,p_value numeric,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid:=auth.uid(); t timestamptz; prev record; target numeric; pending numeric; deadline timestamptz;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Sessão inválida' USING ERRCODE='42501'; END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('stake','loss','minutes') OR p_value IS NULL OR p_value<0
    OR p_value>(CASE WHEN p_kind='minutes' THEN 1440 ELSE 100000 END)
    OR p_value<>round(p_value,CASE WHEN p_kind='minutes' THEN 0 ELSE 2 END) THEN
    RAISE EXCEPTION 'Limite inválido' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível' USING ERRCODE='42501'; END IF;
  t:=clock_timestamp();
  SELECT * INTO STRICT prev FROM private.player_limit_state(actor,t) s WHERE s.kind=p_kind;
  IF p_revision IS DISTINCT FROM prev.revision THEN
    RAISE EXCEPTION 'O limite mudou' USING ERRCODE='P7114';
  END IF;
  target:=least(prev.active,p_value);
  IF p_value>prev.active THEN
    IF (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2' THEN
      RAISE EXCEPTION 'Confirme o autenticador' USING ERRCODE='P7113';
    END IF;
    IF EXISTS(SELECT FROM private.participation_controls WHERE user_id=actor AND excluded_until>t)
       OR EXISTS(SELECT FROM public.profiles WHERE id=actor AND is_banned) THEN
      RAISE EXCEPTION 'Aumento indisponível' USING ERRCODE='42501';
    END IF;
    pending:=p_value;
    deadline:=CASE WHEN prev.requested=p_value THEN prev.effective_at ELSE t+interval '24 hours' END;
  END IF;
  INSERT INTO private.player_limits(user_id,kind,active,requested,effective_at,revision)
    VALUES(actor,p_kind,target,pending,deadline,prev.revision+1)
    ON CONFLICT (user_id,kind) DO UPDATE SET active=EXCLUDED.active,requested=EXCLUDED.requested,
      effective_at=EXCLUDED.effective_at,revision=EXCLUDED.revision;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(actor,'player_limit_changed','profile',actor,jsonb_build_object('kind',p_kind,
      'previous',prev.active,'previous_request',prev.requested,'active',target,'requested',pending,
      'effective_at',deadline,'revision',prev.revision+1,'changed_at',t));
  RETURN jsonb_build_object('active',target,'requested',pending,'effective_at',deadline);
END $$;

CREATE FUNCTION public.get_player_limits() RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC SELECT dashboard_internal.get_player_limits(); END;
CREATE FUNCTION public.set_player_limit(p_kind text,p_value numeric,p_revision integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC SELECT dashboard_internal.set_player_limit(p_kind,p_value,p_revision); END;
REVOKE ALL ON FUNCTION dashboard_internal.get_player_limits(),dashboard_internal.set_player_limit(text,numeric,integer),
  public.get_player_limits(),public.set_player_limit(text,numeric,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION dashboard_internal.get_player_limits(),dashboard_internal.set_player_limit(text,numeric,integer),
  public.get_player_limits(),public.set_player_limit(text,numeric,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
