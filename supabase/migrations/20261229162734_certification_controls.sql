BEGIN;

-- A single heartbeat replaces a global Realtime room containing account IDs.
-- Do not grant browser roles USAGE on the general-purpose private schema.
CREATE SCHEMA dashboard_internal;
REVOKE ALL ON SCHEMA dashboard_internal FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA dashboard_internal TO authenticated;
CREATE INDEX IF NOT EXISTS profiles_recent_activity ON public.profiles(last_seen_at)
  WHERE NOT coalesce(is_banned,false);
CREATE FUNCTION dashboard_internal.heartbeat() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id=actor AND NOT coalesce(is_banned,false)
  ) THEN RAISE EXCEPTION 'Conta indisponível' USING ERRCODE='42501'; END IF;
  UPDATE public.profiles SET last_seen_at=now() WHERE id=actor
    AND (last_seen_at IS NULL OR last_seen_at<now()-interval '30 seconds');
  RETURN (SELECT count(*) FROM public.profiles WHERE NOT coalesce(is_banned,false)
    AND last_seen_at>=now()-interval '2 minutes');
END $$;
CREATE FUNCTION public.dashboard_heartbeat() RETURNS bigint
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT dashboard_internal.heartbeat()
$$;
REVOKE ALL ON FUNCTION dashboard_internal.heartbeat(),public.dashboard_heartbeat() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION dashboard_internal.heartbeat(),public.dashboard_heartbeat() TO authenticated;

-- Only active members may use community chat. The service posts bot replies
-- separately, with the longer text limit allowed by the table constraint.
DROP POLICY IF EXISTS global_messages_select ON public.global_messages;
DROP POLICY IF EXISTS global_messages_insert ON public.global_messages;
REVOKE ALL ON public.global_messages FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT (user_id,content) ON public.global_messages TO authenticated;
CREATE POLICY global_messages_select ON public.global_messages FOR SELECT TO authenticated
  USING ((SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND NOT coalesce(is_banned,false))));
CREATE POLICY global_messages_insert ON public.global_messages FOR INSERT TO authenticated
  WITH CHECK (user_id=(SELECT auth.uid()) AND length(btrim(content)) BETWEEN 1 AND 200
    AND (SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND NOT coalesce(is_banned,false))));
CREATE INDEX IF NOT EXISTS global_messages_actor_time ON public.global_messages(user_id,created_at DESC);
CREATE FUNCTION private.limit_chat_posts() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user='authenticated' THEN
    PERFORM pg_advisory_xact_lock(hashtext('chat:'||auth.uid()::text));
    IF EXISTS (SELECT 1 FROM public.global_messages WHERE user_id=auth.uid()
        AND created_at>clock_timestamp()-interval '2 seconds') THEN
      RAISE EXCEPTION 'Aguarde dois segundos antes de enviar outra mensagem.' USING ERRCODE='P0001';
    END IF;
    NEW.created_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.limit_chat_posts() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER limit_chat_posts BEFORE INSERT ON public.global_messages
  FOR EACH ROW EXECUTE FUNCTION private.limit_chat_posts();

-- One consistent aggregate, independent of the PostgREST response row limit.
-- Only the server action with a verified active AAL2 administrator may call it.
CREATE FUNCTION public.admin_demo_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'users', (SELECT count(*) FROM public.profiles),
    'active', (SELECT count(*) FROM public.profiles WHERE NOT coalesce(is_banned,false)
      AND last_seen_at>=now()-interval '2 minutes'),
    'balance', (SELECT coalesce(sum(balance),0) FROM public.wallets),
    'revenue', (SELECT coalesce(sum(amount),0) FROM public.house_revenue),
    'games', count(*),
    'playing', count(*) FILTER (WHERE status='playing'),
    'waiting', count(*) FILTER (WHERE status='waiting')
  ) FROM public.games
$$;
REVOKE ALL ON FUNCTION public.admin_demo_stats() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_demo_stats() TO service_role;

-- Changes via the admin UI and direct authenticated updates share this audit.
-- Failure to write the event must roll back the privilege change.
CREATE FUNCTION private.audit_profile_access() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NOT NULL AND (actor=OLD.id OR NOT public.is_admin()) THEN
    RAISE EXCEPTION 'Alteração de acesso recusada' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
  VALUES (actor, CASE
    WHEN OLD.role IS DISTINCT FROM NEW.role AND NEW.role='admin' THEN 'promote_admin'
    WHEN OLD.role IS DISTINCT FROM NEW.role THEN 'change_role'
    WHEN NEW.is_banned THEN 'ban_user' ELSE 'unban_user' END, 'profile', OLD.id,
    jsonb_build_object('previous_role',OLD.role,'new_role',NEW.role,
      'previous_status',OLD.is_banned,'new_status',NEW.is_banned,
      'source',CASE WHEN actor IS NULL THEN 'system' ELSE 'authenticated' END));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.audit_profile_access() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER audit_profile_access AFTER UPDATE OF role,is_banned ON public.profiles
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.is_banned IS DISTINCT FROM NEW.is_banned)
  EXECUTE FUNCTION private.audit_profile_access();

-- Mark the single timed play under the same game lock and transaction.
-- Existing moves retain NULL because their origin cannot be reconstructed.
ALTER TABLE public.game_moves ADD COLUMN automatic boolean;
ALTER TABLE public.game_moves ALTER COLUMN automatic SET DEFAULT false;
CREATE OR REPLACE FUNCTION public.process_turn_timeout(p_game_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.games; p public.game_players; lead text; chosen text; outcome jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    PERFORM private.require_player(auth.uid());
    IF NOT public.is_game_participant(p_game_id,auth.uid()) THEN RAISE EXCEPTION 'Não autorizado' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT * INTO g FROM public.games WHERE id=p_game_id FOR UPDATE;
  IF g.id IS NULL OR g.status<>'playing' THEN RETURN jsonb_build_object('error','Jogo inativo'); END IF;
  IF g.turn_started_at IS NULL OR g.turn_started_at+interval '30 seconds'>clock_timestamp() THEN
    RETURN jsonb_build_object('error','O turno ainda não terminou');
  END IF;
  SELECT * INTO p FROM public.game_players WHERE game_id=p_game_id AND position=g.current_turn;
  SELECT public.card_suit(m.card) INTO lead FROM public.game_moves m WHERE game_id=p_game_id AND round_number=g.current_round AND trick_number=g.current_trick ORDER BY played_at LIMIT 1;
  SELECT c INTO chosen FROM jsonb_array_elements_text(p.hand) c
    ORDER BY CASE WHEN public.card_suit(c)=lead THEN 0 ELSE 1 END, public.card_value(c),c LIMIT 1;
  IF chosen IS NULL THEN RETURN jsonb_build_object('error','Sem cartas'); END IF;
  outcome := private.process_play_card(p_game_id,chosen,p.user_id);
  IF (outcome->>'success')::boolean THEN
    UPDATE public.game_moves AS m SET automatic=true
      WHERE m.game_id=g.id AND m.player_id=p.user_id AND m.card=chosen
        AND m.round_number=g.current_round AND m.trick_number=g.current_trick AND m.automatic=false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Não foi possível registar a origem da jogada'; END IF;
  END IF;
  RETURN outcome;
END $$;

-- At settlement the engine has already posted the prizes/refunds and fee.
-- Keep a per-player receipt independent of subsequent wallet activity.
CREATE TABLE public.game_receipts (
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  game_id uuid NOT NULL REFERENCES public.games(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  balance_after numeric(12,2) NOT NULL,
  received numeric(12,2) NOT NULL,
  table_fee numeric(12,2) NOT NULL,
  PRIMARY KEY (user_id, game_id)
);
CREATE INDEX game_receipts_game ON public.game_receipts(game_id);
ALTER TABLE public.game_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.game_receipts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.game_receipts TO authenticated,service_role;
CREATE POLICY own_receipt ON public.game_receipts FOR SELECT TO authenticated
  USING (user_id=(SELECT auth.uid()));
CREATE INDEX IF NOT EXISTS transactions_game_receipt ON public.transactions(reference_id,wallet_id)
  WHERE type IN ('win','refund');
CREATE INDEX IF NOT EXISTS house_revenue_game ON public.house_revenue(game_id);

CREATE FUNCTION private.record_game_receipts() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE fee numeric; written integer;
BEGIN
  SELECT coalesce(sum(amount),0) INTO fee FROM public.house_revenue WHERE game_id=NEW.game_id;
  INSERT INTO public.game_receipts(user_id,game_id,balance_after,received,table_fee)
    SELECT gp.user_id, gp.game_id, w.balance, coalesce(sum(t.amount),0), fee
    FROM public.game_players gp JOIN public.wallets w ON w.user_id=gp.user_id
    LEFT JOIN public.transactions t ON t.wallet_id=w.id AND t.reference_id=gp.game_id
      AND t.type IN ('win','refund')
    WHERE gp.game_id=NEW.game_id GROUP BY gp.user_id,gp.game_id,w.balance;
  GET DIAGNOSTICS written = ROW_COUNT;
  IF written <> 4 THEN RAISE EXCEPTION 'Liquidação incompleta'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.record_game_receipts() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER record_game_receipts AFTER INSERT ON private.game_effects
  FOR EACH ROW EXECUTE FUNCTION private.record_game_receipts();

-- Keep each lock window short. Keyset paging skips malformed games until the
-- next tick. Overlapping workers skip locked rows, the engine rechecks expiry.
CREATE INDEX IF NOT EXISTS games_expired_turns ON public.games(turn_started_at,id) WHERE status='playing';
CREATE FUNCTION public.process_expired_turns(p_before timestamptz DEFAULT NULL,
  p_after_time timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  cutoff timestamptz := least(p_before,clock_timestamp()-interval '30 seconds');
  g record; processed integer := 0; failed integer := 0; result jsonb;
  last_id uuid; last_start timestamptz;
BEGIN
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
  RETURN jsonb_build_object('processed',processed,'failed',failed,'before',cutoff,
    'after_time',last_start,'after_id',last_id,'more',processed+failed=20);
END $$;
REVOKE ALL ON FUNCTION public.process_expired_turns(timestamptz,timestamptz,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_expired_turns(timestamptz,timestamptz,uuid) TO service_role;
COMMIT;
