-- Laboratory exercise only. Never installed by app migrations or Supabase.
-- The harness marks one disposable native PG database and drops it on exit.
DO $$
BEGIN
 IF current_setting('sueca.continuity_lab', true) IS DISTINCT FROM 'fixture'
   OR current_setting('application_name') <> 'sueca-local-test'
   OR EXISTS (SELECT FROM auth.users)
   OR EXISTS (SELECT FROM public.games) THEN
   RAISE EXCEPTION 'Requires an empty disposable test cluster';
 END IF;
END $$;
CREATE SCHEMA continuity_lab;
REVOKE ALL ON SCHEMA continuity_lab FROM PUBLIC;
ALTER TABLE public.games ADD COLUMN suspended_at timestamptz,
 ADD COLUMN suspension_revision integer NOT NULL DEFAULT 0;
CREATE TABLE continuity_lab.holds(
  game_id uuid PRIMARY KEY REFERENCES public.games(id), opened_by uuid NOT NULL,
  remaining interval NOT NULL CHECK(remaining > interval '0' AND remaining <= interval '30 seconds')
);
CREATE TABLE continuity_lab.actions(
  request_id uuid PRIMARY KEY, game_id uuid NOT NULL, actor uuid NOT NULL,
  operation text NOT NULL, revision integer NOT NULL, reason text NOT NULL,
  UNIQUE(game_id, revision)
);
CREATE TABLE continuity_lab.notifications(
  owner_id uuid NOT NULL, game_id uuid NOT NULL, revision integer NOT NULL,
  operation text NOT NULL, returned numeric NOT NULL,
  PRIMARY KEY(owner_id,game_id,revision)
);
ALTER TABLE continuity_lab.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_notice ON continuity_lab.notifications FOR SELECT TO authenticated
 USING(owner_id=(SELECT auth.uid()));
GRANT USAGE ON SCHEMA continuity_lab TO authenticated;
GRANT SELECT ON continuity_lab.notifications TO authenticated;
CREATE FUNCTION continuity_lab.resolve(p_game uuid,p_operation text,p_expected integer,p_reason text,p_request uuid)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 actual public.games;
 prior continuity_lab.actions;
 hold continuity_lab.holds;
 participant record;
 moment timestamptz;
 revision_now integer;
 returned numeric:=0;
BEGIN
 PERFORM 1 FROM public.profiles WHERE id=actor FOR SHARE;
 IF NOT public.is_admin() OR actor IS NULL OR EXISTS(
   SELECT FROM public.game_players WHERE game_id=p_game AND user_id=actor
 ) THEN RAISE EXCEPTION 'Not an independent reviewer' USING ERRCODE='42501'; END IF;
 IF p_operation IS NULL OR p_operation NOT IN ('pause','resume','void')
    OR p_request IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 200 THEN
    RAISE EXCEPTION 'Missing reason or action' USING ERRCODE='22023';
 END IF;
 SELECT * INTO actual FROM public.games WHERE id=p_game AND ledger_mode='beta' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing lab table'; END IF;
 SELECT * INTO prior FROM continuity_lab.actions WHERE request_id=p_request;
 IF FOUND THEN
   IF (prior.actor,prior.game_id,prior.operation,prior.reason,prior.revision)
    IS DISTINCT FROM (actor,p_game,p_operation,p_reason,p_expected+1) THEN
     RAISE EXCEPTION 'Conflicting retry' USING ERRCODE='22023';
   END IF;
   RETURN prior.revision;
 END IF;
 IF actual.status<>'playing' OR p_expected IS DISTINCT FROM actual.suspension_revision OR
   (SELECT count(*) FROM public.game_players WHERE game_id=p_game)<>4 OR
   EXISTS(SELECT FROM private.game_effects WHERE game_id=p_game) OR
   EXISTS(SELECT FROM public.game_receipts WHERE game_id=p_game) OR
   EXISTS(SELECT FROM public.house_revenue WHERE game_id=p_game) THEN
   RAISE EXCEPTION 'Inactive, changed or settled table';
 END IF;
 revision_now:=p_expected+1;
 moment:=clock_timestamp();
 IF p_operation='pause' THEN
   IF actual.turn_started_at IS NULL OR actual.suspended_at IS NOT NULL OR
      actual.turn_started_at+interval '30 seconds'<=moment THEN RAISE EXCEPTION 'No active time'; END IF;
   INSERT INTO continuity_lab.holds VALUES(p_game,actor,actual.turn_started_at+interval '30 seconds'-moment);
   UPDATE public.games SET turn_started_at=NULL,suspended_at=moment,suspension_revision=revision_now,
     updated_at=moment WHERE id=p_game;
 ELSE
   DELETE FROM continuity_lab.holds WHERE game_id=p_game RETURNING * INTO hold;
   IF NOT FOUND OR actual.suspended_at IS NULL THEN RAISE EXCEPTION 'Pause first'; END IF;
   IF p_operation='resume' THEN
     UPDATE public.games SET suspended_at=NULL,turn_started_at=moment+hold.remaining-interval '30 seconds',
       suspension_revision=revision_now,updated_at=moment WHERE id=p_game;
   ELSE
     IF actor=hold.opened_by THEN RAISE EXCEPTION 'Second reviewer required' USING ERRCODE='42501'; END IF;
     IF (SELECT count(*) FROM public.wallets w JOIN public.game_players gp ON gp.user_id=w.user_id
         WHERE gp.game_id=p_game AND w.ledger_mode='beta')<>4 THEN RAISE EXCEPTION 'Wallet mismatch'; END IF;
     returned:=actual.stake;
     FOR participant IN SELECT w.id FROM public.wallets w JOIN public.game_players gp ON gp.user_id=w.user_id
         WHERE gp.game_id=p_game AND w.ledger_mode='beta' ORDER BY w.id FOR UPDATE OF w LOOP
       IF (SELECT sum(amount) FROM public.transactions WHERE wallet_id=participant.id
            AND reference_id=p_game AND ledger_mode='beta') IS DISTINCT FROM -returned THEN
         RAISE EXCEPTION 'Entry does not reconcile';
       END IF;
       UPDATE public.wallets SET balance=balance+returned,updated_at=clock_timestamp() WHERE id=participant.id;
       INSERT INTO public.transactions(wallet_id,amount,type,description,reference_id)
         VALUES(participant.id,returned,'refund','Anulação no ensaio local',p_game);
     END LOOP;
     UPDATE public.games SET status='cancelled',suspended_at=NULL,suspension_revision=revision_now,
       updated_at=clock_timestamp() WHERE id=p_game;
   END IF;
 END IF;
 INSERT INTO continuity_lab.actions VALUES(p_request,p_game,actor,p_operation,revision_now,p_reason);
 INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details,created_at)
   VALUES(actor,'lab_'||p_operation,'game',p_game,jsonb_build_object('reason',p_reason,
    'request',p_request,'revision',revision_now,'returned_per_player',returned),clock_timestamp());
 INSERT INTO continuity_lab.notifications
   SELECT user_id,p_game,revision_now,p_operation,returned FROM public.game_players WHERE game_id=p_game;
 RETURN revision_now;
END $$;
REVOKE ALL ON FUNCTION continuity_lab.resolve(uuid,text,integer,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION continuity_lab.resolve(uuid,text,integer,text,uuid) TO authenticated;
