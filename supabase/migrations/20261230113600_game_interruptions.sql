-- Manual beta-only intervention. No changes to the rules, scheduler or settlement.
-- Apply as one transaction, after 20261230102254_isolate_authenticated_routines.
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

-- The existing snapshot serialises the games row, so never put reasons, staff
-- identities or request keys there. Odd revisions are held, even ones are live
-- or closed. A proposal advances by two and leaves the clock frozen.
ALTER TABLE public.games
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspension_revision integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT interruption_clock CHECK (
    suspension_revision>=0 AND
    ((suspension_revision%2=0 AND suspended_at IS NULL) OR
     (suspension_revision%2=1 AND suspended_at IS NOT NULL AND status='playing'
       AND ledger_mode='beta' AND turn_started_at IS NULL))
  ) NOT VALID;

CREATE TABLE private.game_interruption_actions (
  game_id uuid NOT NULL REFERENCES public.games(id),
  revision integer NOT NULL,
  request_id uuid UNIQUE NOT NULL,
  actor uuid NOT NULL,
  operation text NOT NULL CHECK(operation IN ('pause','resume','propose_void','void')),
  reason text NOT NULL,
  occurred_at timestamptz NOT NULL,
  expected_turn timestamptz,
  remaining interval NOT NULL CHECK(remaining > interval '0' AND remaining <= interval '30 seconds'),
  PRIMARY KEY(game_id,revision)
);
CREATE TABLE private.game_interruption_notices (
  owner_id uuid NOT NULL,
  game_id uuid NOT NULL,
  revision integer NOT NULL,
  operation text NOT NULL CHECK(operation IN ('pause','resume','void')),
  recorded_at timestamptz NOT NULL,
  returned numeric(12,2) NOT NULL CHECK(returned>=0),
  PRIMARY KEY(owner_id,game_id,revision),
  FOREIGN KEY(game_id,revision) REFERENCES private.game_interruption_actions(game_id,revision)
);
CREATE INDEX interruption_history ON private.game_interruption_notices(owner_id,recorded_at DESC,game_id,revision DESC);
CREATE INDEX interruption_notice_action ON private.game_interruption_notices(game_id,revision);
ALTER TABLE private.game_interruption_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.game_interruption_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.game_interruption_actions,private.game_interruption_notices
  FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY no_browser_intervention ON private.game_interruption_actions
  AS RESTRICTIVE FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);
CREATE POLICY no_browser_notice ON private.game_interruption_notices
  AS RESTRICTIVE FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);

-- One extra item lets the UI offer another page without a total count.
CREATE FUNCTION dashboard_internal.admin_game_interruptions(p_game uuid,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor_id uuid:=auth.uid();
BEGIN
  IF actor_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrador com MFA necessário' USING ERRCODE='42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY suspended_at NULLS LAST,game_id),'[]'::jsonb)
    FROM (
      SELECT g.id game_id,g.suspended_at,g.suspension_revision revision,g.stake,
             g.turn_started_at,a.operation,a.reason,a.actor=actor_id AS own_review,
             ceil(extract(epoch FROM a.remaining)) AS seconds_left
      FROM public.games g LEFT JOIN private.game_interruption_actions a
        ON a.game_id=g.id AND a.revision=g.suspension_revision AND g.suspended_at IS NOT NULL
      WHERE g.status='playing' AND g.ledger_mode='beta' AND (p_game IS NULL OR g.id=p_game)
        AND NOT EXISTS (SELECT FROM public.game_players gp WHERE gp.game_id=g.id AND gp.user_id=actor_id)
      ORDER BY g.suspended_at NULLS LAST,g.id LIMIT 21 OFFSET greatest(0,least(p_offset,100000))
    ) item);
END $$;

CREATE FUNCTION dashboard_internal.my_game_interruptions(p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão necessária' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(item) ORDER BY recorded_at DESC,game_id,revision DESC),'[]'::jsonb)
    FROM (
      SELECT n.game_id,n.revision,n.operation,n.recorded_at,n.returned
      FROM private.game_interruption_notices n WHERE n.owner_id=auth.uid()
      ORDER BY n.recorded_at DESC,n.game_id,n.revision DESC LIMIT 21 OFFSET greatest(0,least(p_offset,100000))
    ) item);
END $$;

CREATE FUNCTION dashboard_internal.review_game_interruption(
  p_game uuid,p_operation text,p_expected integer,p_expected_turn timestamptz,p_reason text,p_request uuid
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor_id uuid:=auth.uid();
  g public.games;
  prior private.game_interruption_actions;
  step_size integer:=CASE WHEN p_operation='propose_void' THEN 2 ELSE 1 END;
  next_revision integer;
  moment timestamptz;
  left_on_clock interval;
  returned_credit numeric(12,2):=0;
  wallet_ids uuid[];
  affected integer;
BEGIN
  -- Keep the same profile-before-game order as the game engine. A participant
  -- may never act on their table, even with an administrative session.
  PERFORM 1 FROM public.profiles WHERE id=actor_id FOR SHARE;
  IF NOT FOUND OR actor_id IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrador com MFA necessário' USING ERRCODE='42501';
  END IF;
  IF p_game IS NULL OR p_request IS NULL OR p_expected IS NULL OR p_expected NOT BETWEEN 0 AND 2147483645
    OR p_operation IS NULL OR p_operation NOT IN ('pause','resume','propose_void','void')
    OR p_reason IS NULL OR p_reason NOT IN ('outage','integrity','clock','recovered','irrecoverable','invalid_state')
    OR (p_operation='resume')<>(p_reason='recovered')
    OR (p_operation IN ('propose_void','void'))<>(p_reason IN ('irrecoverable','invalid_state'))
    OR (p_operation='pause')<>(p_expected_turn IS NOT NULL) THEN
    RAISE EXCEPTION 'Pedido de intervenção inválido' USING ERRCODE='22023';
  END IF;
  next_revision:=p_expected+step_size;
  SELECT * INTO g FROM public.games WHERE id=p_game AND ledger_mode='beta' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mesa indisponível'; END IF;
  IF g.host_id=actor_id OR EXISTS (SELECT FROM public.game_players WHERE game_id=p_game AND user_id=actor_id) THEN
    RAISE EXCEPTION 'Revisor impedido' USING ERRCODE='42501';
  END IF;
  SELECT * INTO prior FROM private.game_interruption_actions WHERE request_id=p_request;
  IF FOUND THEN
    IF (prior.actor,prior.game_id,prior.operation,prior.reason,prior.revision,prior.expected_turn)
      IS DISTINCT FROM (actor_id,p_game,p_operation,p_reason,next_revision,p_expected_turn) THEN
      RAISE EXCEPTION 'Pedido incompatível' USING ERRCODE='22023';
    END IF;
    RETURN prior.revision;
  END IF;
  IF g.status<>'playing' OR g.winner_team IS NOT NULL OR g.suspension_revision<>p_expected
    OR g.turn_started_at IS DISTINCT FROM p_expected_turn
    OR (SELECT count(*) FROM public.game_players WHERE game_id=p_game)<>4
    OR EXISTS (SELECT FROM private.game_effects WHERE game_id=p_game)
    OR EXISTS (SELECT FROM private.commission_effects WHERE game_id=p_game)
    OR EXISTS (SELECT FROM public.game_receipts WHERE game_id=p_game)
    OR EXISTS (SELECT FROM public.house_revenue WHERE game_id=p_game) THEN
    RAISE EXCEPTION 'A mesa mudou ou não admite intervenção';
  END IF;

  moment:=clock_timestamp();
  IF p_operation='pause' THEN
    left_on_clock:=g.turn_started_at+interval '30 seconds'-moment;
    IF g.suspended_at IS NOT NULL OR left_on_clock<=interval '0' OR left_on_clock>interval '30 seconds' THEN
      RAISE EXCEPTION 'O turno mudou ou terminou';
    END IF;
    UPDATE public.games SET turn_started_at=NULL,suspended_at=moment,suspension_revision=next_revision,
      updated_at=moment WHERE id=p_game;
  ELSE
    SELECT * INTO prior FROM private.game_interruption_actions WHERE game_id=p_game AND revision=p_expected;
    IF NOT FOUND OR g.suspended_at IS NULL OR prior.operation NOT IN ('pause','propose_void') THEN
      RAISE EXCEPTION 'Suspensão necessária';
    END IF;
    left_on_clock:=prior.remaining;
    IF p_operation='resume' THEN
      IF moment<=g.suspended_at THEN RAISE EXCEPTION 'Relógio inconsistente'; END IF;
      UPDATE public.games SET suspended_at=NULL,turn_started_at=moment+left_on_clock-interval '30 seconds',
        suspension_revision=next_revision,updated_at=moment WHERE id=p_game;
    ELSIF p_operation='propose_void' THEN
      IF prior.operation<>'pause' OR prior.actor<>actor_id THEN
        RAISE EXCEPTION 'Proposta reservada a quem suspendeu' USING ERRCODE='42501';
      END IF;
      UPDATE public.games SET suspension_revision=next_revision,updated_at=moment WHERE id=p_game;
    ELSE
      IF prior.operation<>'propose_void' OR prior.actor=actor_id OR prior.reason<>p_reason THEN
        RAISE EXCEPTION 'Proposta e segunda revisão necessárias' USING ERRCODE='42501';
      END IF;
      -- A revoked proposal cannot authorise credits. Do not deadlock an
      -- in-flight account change which may itself need the game lock.
      PERFORM 1 FROM public.profiles WHERE id=prior.actor AND role='admin' AND NOT coalesce(is_banned,false)
        FOR SHARE NOWAIT;
      IF NOT FOUND THEN RAISE EXCEPTION 'Primeira revisão inválida' USING ERRCODE='42501'; END IF;
      SELECT array_agg(locked.id) INTO wallet_ids FROM (
        SELECT w.id FROM public.wallets w JOIN public.game_players gp ON gp.user_id=w.user_id
        WHERE gp.game_id=p_game AND w.ledger_mode='beta' AND w.currency='MZN'
        ORDER BY w.id FOR UPDATE OF w
      ) locked;
      IF cardinality(wallet_ids) IS DISTINCT FROM 4 OR g.stake<=0 OR g.stake='NaN'::numeric THEN
        RAISE EXCEPTION 'Entradas inválidas';
      END IF;
      -- Include earlier exits and re-entries in the waiting room. Each
      -- participant owes exactly one entry. Former occupants must net to zero.
      IF EXISTS (
        SELECT FROM public.transactions t WHERE t.reference_id=p_game GROUP BY t.wallet_id
        HAVING NOT bool_and(t.ledger_mode='beta' AND ((t.type='bet' AND t.amount=-g.stake)
          OR (t.type='refund' AND t.amount=g.stake)))
          OR sum(t.amount)<>CASE WHEN t.wallet_id=ANY(wallet_ids) THEN -g.stake ELSE 0 END
      ) OR (SELECT count(DISTINCT wallet_id) FROM public.transactions
        WHERE reference_id=p_game AND wallet_id=ANY(wallet_ids))<>4 THEN
        RAISE EXCEPTION 'Entradas por reconciliar';
      END IF;
      returned_credit:=g.stake;
      moment:=clock_timestamp();
      WITH refunded AS (
        UPDATE public.wallets SET balance=balance+returned_credit,updated_at=moment
          WHERE id=ANY(wallet_ids) RETURNING id
      )
      INSERT INTO public.transactions(wallet_id,amount,type,description,reference_id,ledger_mode,created_at)
        SELECT id,returned_credit,'refund','Partida anulada · créditos de teste devolvidos',p_game,'beta',moment
        FROM refunded;
      GET DIAGNOSTICS affected = ROW_COUNT;
      IF affected<>4 THEN RAISE EXCEPTION 'Devolução incompleta'; END IF;
      UPDATE public.games SET status='cancelled',suspended_at=NULL,suspension_revision=next_revision,
        updated_at=moment WHERE id=p_game;
    END IF;
  END IF;
  INSERT INTO private.game_interruption_actions(game_id,revision,request_id,actor,operation,reason,occurred_at,expected_turn,remaining)
    VALUES(p_game,next_revision,p_request,actor_id,p_operation,p_reason,moment,p_expected_turn,left_on_clock);
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details,created_at)
    VALUES(actor_id,'game_interruption_'||p_operation,'game',p_game,jsonb_build_object(
      'reason',p_reason,'request',p_request,'revision',next_revision,'previous_revision',p_expected,
      'ledger_mode','beta','returned_per_player',returned_credit,'remaining_seconds',extract(epoch FROM left_on_clock)),moment);
  IF p_operation<>'propose_void' THEN
    INSERT INTO private.game_interruption_notices(owner_id,game_id,revision,operation,recorded_at,returned)
      SELECT user_id,p_game,next_revision,p_operation,moment,returned_credit FROM public.game_players WHERE game_id=p_game;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected<>4 THEN RAISE EXCEPTION 'Avisos incompletos'; END IF;
  END IF;
  RETURN next_revision;
END $$;

CREATE FUNCTION public.admin_game_interruptions(p_game uuid,p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC SELECT dashboard_internal.admin_game_interruptions($1,$2); END;
CREATE FUNCTION public.my_game_interruptions(p_offset integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC SELECT dashboard_internal.my_game_interruptions($1); END;
CREATE FUNCTION public.review_game_interruption(
  p_game uuid,p_operation text,p_expected integer,p_expected_turn timestamptz,p_reason text,p_request uuid
) RETURNS integer LANGUAGE sql SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC SELECT dashboard_internal.review_game_interruption($1,$2,$3,$4,$5,$6); END;
REVOKE ALL ON FUNCTION
  public.admin_game_interruptions(uuid,integer),dashboard_internal.admin_game_interruptions(uuid,integer),
  public.my_game_interruptions(integer),dashboard_internal.my_game_interruptions(integer),
  public.review_game_interruption(uuid,text,integer,timestamptz,text,uuid),
  dashboard_internal.review_game_interruption(uuid,text,integer,timestamptz,text,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
  public.admin_game_interruptions(uuid,integer),dashboard_internal.admin_game_interruptions(uuid,integer),
  public.my_game_interruptions(integer),dashboard_internal.my_game_interruptions(integer),
  public.review_game_interruption(uuid,text,integer,timestamptz,text,uuid),
  dashboard_internal.review_game_interruption(uuid,text,integer,timestamptz,text,uuid)
  TO authenticated;
NOTIFY pgrst,'reload schema';
