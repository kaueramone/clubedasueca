-- Complete civil days in Maputo. The invoker-facing API preserves the caller's
-- identity. Only the internal implementation can read seats across accounts.
SET LOCAL lock_timeout = '2s';

CREATE FUNCTION dashboard_internal.fair_play_report(p_end date, p_days integer, p_operation text, p_expected jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  reviewer uuid := auth.uid();
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Maputo')::date;
  start_day date;
  snapshot jsonb;
BEGIN
  IF reviewer IS NULL OR (auth.jwt()->>'aal') IS DISTINCT FROM 'aal2'
     OR public.is_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Acesso reservado à administração com segundo factor' USING ERRCODE='42501';
  END IF;
  IF p_end IS NULL OR p_end >= today OR p_end < today-90
     OR p_days IS NULL OR p_days NOT IN (1,7,30)
     OR p_operation IS NULL OR p_operation NOT IN ('preview','review','escalate','export') THEN
    RAISE EXCEPTION 'Período ou operação inválidos' USING ERRCODE='22023';
  END IF;
  start_day := p_end - (p_days-1);
  IF start_day < today-90 THEN
    RAISE EXCEPTION 'Período fora dos 90 dias anteriores' USING ERRCODE='22023';
  END IF;

  WITH source AS MATERIALIZED (
    SELECT g.id, g.created_at, g.score_a, g.score_b,
      array_agg(p.user_id ORDER BY p.position) AS players,
      array_agg(p.user_id ORDER BY p.user_id) AS quartet,
      count(DISTINCT p.user_id)=4 AND count(DISTINCT p.position)=4 AND
      bool_and(p.team=CASE WHEN p.position IN (0,2) THEN 'A' ELSE 'B' END)
      AND coalesce(g.score_a BETWEEN 0 AND 120 AND g.score_b BETWEEN 0 AND 120
          AND g.score_a+g.score_b=120,false) AS valid
    FROM public.games g LEFT JOIN public.game_players p ON p.game_id=g.id
    WHERE g.status='finished'
      AND g.created_at >= (start_day::timestamp AT TIME ZONE 'Africa/Maputo')
      AND g.created_at < ((p_end+1)::timestamp AT TIME ZONE 'Africa/Maputo')
    GROUP BY g.id
  ), teams AS (
    SELECT *, ARRAY[least(players[1],players[3]),greatest(players[1],players[3])] AS a,
              ARRAY[least(players[2],players[4]),greatest(players[2],players[4])] AS b
    FROM source WHERE valid
  ), matches AS MATERIALIZED (
    SELECT id,created_at,quartet,least(a,b) AS first_team,greatest(a,b) AS second_team,
      CASE WHEN a<b THEN score_a ELSE score_b END AS first_score
    FROM teams
  ), repeated AS (
    SELECT team FROM (
      SELECT first_team AS team FROM matches UNION ALL SELECT second_team FROM matches
    ) pairs GROUP BY team HAVING count(*)>=5
  ), series AS (
    -- Compare the same two teams even if they swap sides or partners swap seats.
    SELECT *, lag(created_at,4) OVER (
      PARTITION BY first_team,second_team ORDER BY created_at,id
    ) AS fourth_previous FROM matches
  ), patterns AS (
    SELECT first_team,second_team,count(*) AS games,
      greatest(count(*) FILTER (WHERE first_score>60),count(*) FILTER (WHERE first_score<60)) AS wins,
      bool_or(created_at-fourth_previous <= interval '60 minutes') AS rapid
    FROM series GROUP BY first_team,second_team HAVING count(*)>=5
  ), switching AS (
    SELECT quartet FROM matches GROUP BY quartet
    HAVING count(*)>=5 AND count(DISTINCT first_team)>1
  ), checks AS (
    SELECT m.id,
      (SELECT count(*)=4 AND count(*) FILTER (WHERE r.user_id=ANY(m.quartet))=4
        FROM public.game_receipts r WHERE r.game_id=m.id) AS receipts_ok,
      count(mv.id) AS moves, count(*) FILTER (WHERE mv.automatic) AS automatic,
      count(mv.automatic) AS labelled
    FROM matches m LEFT JOIN public.game_moves mv ON mv.game_id=m.id
    GROUP BY m.id,m.quartet
  )
  SELECT jsonb_build_object(
    'schema','sueca-integrity-1','zone','Africa/Maputo','start',start_day,'end',p_end,'days',p_days,
    'finished',(SELECT count(*) FROM source),'included',(SELECT count(*) FROM matches),
    'excluded',(SELECT count(*) FROM source WHERE NOT valid),
    'ties',(SELECT count(*) FROM matches WHERE first_score=60),
    'pairs',(SELECT count(*) FROM repeated),
    'rematches',(SELECT count(*) FROM patterns),
    'rapid',(SELECT count(*) FROM patterns WHERE rapid),
    'dominant',(SELECT count(*) FROM patterns WHERE wins*5 >= games*4),
    'combined',(SELECT count(*) FROM patterns WHERE rapid AND wins*5 >= games*4),
    'switches',(SELECT count(*) FROM switching),
    'automatic',(SELECT count(*) FROM checks WHERE automatic>0),
    'incompleteMoves',(SELECT count(*) FROM checks WHERE moves<>40 OR labelled<>40),
    'incompleteReceipts',(SELECT count(*) FROM checks WHERE NOT receipts_ok)
  ) INTO snapshot;

  IF p_operation<>'preview' THEN
    IF p_expected IS DISTINCT FROM snapshot THEN
      RAISE EXCEPTION 'Consulte novamente o período' USING ERRCODE='P7104';
    END IF;
    IF NOT EXISTS (
      SELECT FROM public.audit_logs a WHERE a.user_id=reviewer AND a.entity_type='integrity_report'
        AND a.details=snapshot AND a.created_at>=statement_timestamp()-interval '15 minutes'
        AND CASE WHEN p_operation='export' THEN a.action IN ('fair_play_review','fair_play_escalate')
                 ELSE a.action='fair_play_preview' END
    ) THEN
      RAISE EXCEPTION 'A consulta ou revisão anterior expirou' USING ERRCODE='P7105';
    END IF;
  END IF;
  -- Log the aggregate and the request, never a delivery claim. Failure to
  -- record an access aborts the same transaction that would return the data.
  INSERT INTO public.audit_logs(user_id,action,entity_type,details)
    VALUES(reviewer,'fair_play_'||p_operation,'integrity_report',snapshot);
  RETURN snapshot;
END $$;

CREATE FUNCTION public.fair_play_report(p_end date,p_days integer,p_operation text,p_expected jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = ''
BEGIN ATOMIC
  SELECT dashboard_internal.fair_play_report(p_end,p_days,p_operation,p_expected);
END;

REVOKE ALL ON FUNCTION public.fair_play_report(date,integer,text,jsonb),
  dashboard_internal.fair_play_report(date,integer,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.fair_play_report(date,integer,text,jsonb),
  dashboard_internal.fair_play_report(date,integer,text,jsonb) TO authenticated;
COMMENT ON FUNCTION public.fair_play_report(date,integer,text,jsonb) IS
  'Audited AAL2 admin aggregate. Human review only. No account or game identifiers returned.';
NOTIFY pgrst, 'reload schema';
