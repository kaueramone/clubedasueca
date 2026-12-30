BEGIN;

-- now() is fixed at transaction start. Waiting for the profile/game locks
-- belongs neither to the time of the move nor to the next player's turn.
ALTER TABLE public.game_moves ALTER COLUMN played_at SET DEFAULT clock_timestamp();

CREATE FUNCTION private.start_next_sueca_turn() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  NEW.turn_started_at := clock_timestamp();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.start_next_sueca_turn() FROM PUBLIC, anon, authenticated;

-- One change to the row, no extra Realtime notification. Deal, cancellation,
-- settlement and other updates never reset the deadline. The fourth player
-- can win the trick and open the next one from the same seat.
CREATE TRIGGER start_next_sueca_turn
  BEFORE UPDATE OF current_turn, current_trick ON public.games
  FOR EACH ROW WHEN (OLD.status='playing' AND NEW.status='playing' AND
    (OLD.current_turn IS DISTINCT FROM NEW.current_turn OR
     OLD.current_trick IS DISTINCT FROM NEW.current_trick))
  EXECUTE FUNCTION private.start_next_sueca_turn();

COMMIT;
