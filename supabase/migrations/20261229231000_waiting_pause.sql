BEGIN;

-- A pause and a seat reservation take the same profile lock. A fourth
-- admission and departure both lock the game before changing seats or funds.
-- Use the existing waiting-room refund paths, never modify a dealt game.
CREATE OR REPLACE FUNCTION public.self_exclude_demo(p_days integer) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  until_at timestamptz;
  room record;
  released integer := 0;
  cancelled integer := 0;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Não autenticado' USING ERRCODE='42501'; END IF;
  IF p_days IS NULL OR p_days NOT IN (1,7,30,90,365) THEN
    RAISE EXCEPTION 'Prazo de pausa inválido';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta indisponível' USING ERRCODE='42501'; END IF;

  FOR room IN
    SELECT g.id,g.host_id FROM public.games g
    WHERE g.status='waiting' AND (g.host_id=actor OR EXISTS (
      SELECT FROM public.game_players p WHERE p.game_id=g.id AND p.user_id=actor))
    ORDER BY g.id FOR UPDATE OF g
  LOOP
    IF room.host_id=actor THEN
      PERFORM public.process_cancel_game(actor,room.id);
      cancelled := cancelled + 1;
    ELSIF EXISTS (SELECT FROM public.game_players WHERE game_id=room.id AND user_id=actor) THEN
      PERFORM public.process_leave_game(actor,room.id);
      INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
        VALUES(actor,'demo_waiting_seat_released','game',room.id,jsonb_build_object('ledger_mode','beta'));
      released := released + 1;
    END IF;
  END LOOP;

  -- The full duration starts after any lock wait, even for an older transaction.
  until_at := clock_timestamp()+make_interval(days=>p_days);
  INSERT INTO private.participation_controls(user_id,excluded_until) VALUES(actor,until_at)
    ON CONFLICT(user_id) DO UPDATE SET excluded_until=greatest(private.participation_controls.excluded_until,EXCLUDED.excluded_until),
      updated_at=clock_timestamp()
    RETURNING excluded_until INTO until_at;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(actor,'demo_self_exclusion','profile',actor,jsonb_build_object('until',until_at,
      'waiting_seats_released',released,'waiting_tables_cancelled',cancelled));
  RETURN until_at;
END $$;
REVOKE ALL ON FUNCTION public.self_exclude_demo(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.self_exclude_demo(integer) TO authenticated;

-- Pre-existing exclusions may still have seats on an upgraded database.
-- Do not disclose the reason or player to the person trying to join.
CREATE FUNCTION private.check_waiting_pause() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.game_players p
    JOIN private.participation_controls c ON c.user_id=p.user_id
    WHERE p.game_id=NEW.id AND c.excluded_until>clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'Mesa indisponível. A entrada foi cancelada.' USING ERRCODE='P7103';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.check_waiting_pause() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER check_waiting_pause BEFORE UPDATE OF status ON public.games
  FOR EACH ROW WHEN (OLD.status='waiting' AND NEW.status='playing')
  EXECUTE FUNCTION private.check_waiting_pause();

COMMIT;
