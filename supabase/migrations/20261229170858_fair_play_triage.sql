BEGIN;

-- Read-only triage. The internal grouping keys never leave the statement.
-- Public callers, including administrators' browser sessions, have no EXECUTE.
CREATE FUNCTION public.admin_fair_play_signals() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH tables AS MATERIALIZED (
    SELECT g.id, g.created_at,
           array_agg(p.user_id ORDER BY p.position) AS players,
           count(p.user_id) = 4 AND bool_and(p.team = CASE WHEN p.position IN (0,2) THEN 'A' ELSE 'B' END) AS valid
      FROM public.games g
      LEFT JOIN public.game_players p ON p.game_id = g.id
     WHERE g.status = 'finished'
       AND g.created_at >= now() - interval '168 hours' AND g.created_at <= now()
     GROUP BY g.id, g.created_at
  ), observations AS (
    -- One unordered pair per table and relation. Display places start at 1.
    SELECT t.id, t.created_at,
           CASE WHEN (i+j)%2 = 0 THEN 'partners' ELSE 'opponents' END AS kind,
           ARRAY[least(players[i],players[j]), greatest(players[i],players[j])] AS members,
           ARRAY[i,j] AS seats
      FROM tables t CROSS JOIN (VALUES (1,2),(1,3),(1,4),(2,3),(2,4),(3,4)) AS pair(i,j)
     WHERE t.valid
    UNION ALL
    -- Swapping the ends of the table or the two seats within a team does
    -- not change this key. Re-partnering the same four accounts does.
    SELECT id, created_at, 'rematch', least(a,b) || greatest(a,b), ARRAY[1,3,2,4]
      FROM (
        SELECT id, created_at,
               ARRAY[least(players[1],players[3]), greatest(players[1],players[3])] AS a,
               ARRAY[least(players[2],players[4]), greatest(players[2],players[4])] AS b
          FROM tables WHERE valid
      ) teams
  ), occurrences AS (
    SELECT *, count(*) OVER (PARTITION BY kind,members) AS games,
           row_number() OVER (PARTITION BY kind,members ORDER BY created_at DESC,id DESC) AS sample_no
      FROM observations
  ), signals AS (
    SELECT kind, members, games, max(created_at) AS latest,
           jsonb_agg(jsonb_build_object('game_id',id,'opened_at',created_at,'seats',seats)
                     ORDER BY sample_no) AS samples
      FROM occurrences
     WHERE games >= 5 AND sample_no <= 5
     GROUP BY kind,members,games
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY kind ORDER BY games DESC,latest DESC,members) AS priority
      FROM signals
  )
  SELECT jsonb_build_object(
    'from_at', now() - interval '168 hours', 'as_of', now(),
    'reviewed', (SELECT count(*) FROM tables WHERE valid),
    'excluded', (SELECT count(*) FROM tables WHERE NOT valid),
    'partners', count(*) FILTER (WHERE kind='partners'),
    'opponents', count(*) FILTER (WHERE kind='opponents'),
    'rematch', count(*) FILTER (WHERE kind='rematch'),
    'signals', coalesce(jsonb_agg(jsonb_build_object(
        'kind',kind,'games',games,'samples',samples
      ) ORDER BY kind,priority) FILTER (WHERE priority <= 20), '[]'::jsonb)
  ) FROM ranked
$$;
REVOKE ALL ON FUNCTION public.admin_fair_play_signals() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fair_play_signals() TO service_role;
COMMENT ON FUNCTION public.admin_fair_play_signals() IS
  'Human review only. Five or more completed tables opened in the past 168 hours. No player identifiers or automatic decisions.';
COMMIT;
