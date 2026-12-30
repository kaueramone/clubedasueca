BEGIN;

-- One bounded, consistent page. RLS still applies. Never include a hand, the
-- private profile, chat, or internal game state in the lobby payload.
CREATE INDEX IF NOT EXISTS games_waiting_page
  ON public.games (created_at DESC, id DESC) WHERE status = 'waiting';

CREATE FUNCTION public.list_waiting_games(p_search text DEFAULT '', p_offset integer DEFAULT 0)
RETURNS TABLE (id uuid, host_id uuid, stake numeric, profiles json, game_players json)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT page.id, page.host_id, page.stake,
    json_build_object('username', page.username, 'avatar_url', page.avatar_url),
    (SELECT coalesce(json_agg(json_build_object(
      'position', gp.position,
      'profiles', json_build_object('username', p.username, 'avatar_url', p.avatar_url)
    ) ORDER BY gp.position), '[]'::json)
     FROM public.game_players gp
     LEFT JOIN public.public_profiles p ON p.id=gp.user_id
     WHERE gp.game_id=page.id)
  FROM (
    SELECT g.id, g.created_at, g.host_id, g.stake, h.username, h.avatar_url
    FROM public.games g
    LEFT JOIN public.public_profiles h ON h.id=g.host_id
    WHERE g.status='waiting'
      AND (SELECT auth.uid()) IS NOT NULL
      AND (coalesce(p_search,'')='' OR
        strpos(lower(h.username),lower(left(p_search,64)))>0)
    ORDER BY g.created_at DESC, g.id DESC
    LIMIT 37 OFFSET greatest(0,p_offset)
  ) page
  ORDER BY page.created_at DESC, page.id DESC
$$;
-- 36 displayed rows plus one lookahead avoids an unbounded total count.
REVOKE ALL ON FUNCTION public.list_waiting_games(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_waiting_games(text,integer) TO authenticated;
COMMIT;
