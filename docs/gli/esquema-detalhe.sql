-- Diagnostic labels only. No SQL, function text, arguments, URLs or policy predicates in the result.
WITH inspected AS (
  SELECT n.nspname||'.'||c.relname AS item,c.oid
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND c.relkind IN ('r','p','v','m')
), parts AS (
  SELECT 'game_policy' AS kind,i.item||'.'||p.polname AS item,
    jsonb_build_array(p.polcmd,p.polpermissive,
      p.polroles='{0}'::oid[],p.polroles=ARRAY['authenticated'::regrole::oid],
      p.polroles=ARRAY['service_role'::regrole::oid],
      pg_get_expr(p.polqual,p.polrelid)='true',pg_get_expr(p.polqual,p.polrelid)='false',
      pg_get_expr(p.polqual,p.polrelid) LIKE '%is_admin()%',
      pg_get_expr(p.polwithcheck,p.polrelid)='true',p.polwithcheck IS NULL) AS info
  FROM inspected i JOIN pg_catalog.pg_policy p ON p.polrelid=i.oid
  WHERE i.item IN ('public.games','public.game_moves','public.game_players')
  UNION ALL
  SELECT 'relation_grants',i.item,
    (SELECT jsonb_agg(bits ORDER BY rank) FROM (
      SELECT rank,string_agg(has_table_privilege(r::name,i.oid,privilege)::int::text,'' ORDER BY ord) AS bits
      FROM unnest(ARRAY['anon','authenticated','service_role']) WITH ORDINALITY AS roles(r,rank)
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER','REFERENCES'])
        WITH ORDINALITY AS perms(privilege,ord)
      GROUP BY rank) permissions)
  FROM inspected i
  UNION ALL
  SELECT 'routine_grants',n.nspname||'.'||p.proname||'/'||p.pronargs,
    jsonb_build_array(p.prosecdef,has_function_privilege('anon',p.oid,'execute'),
      has_function_privilege('authenticated',p.oid,'execute'),has_function_privilege('service_role',p.oid,'execute'))
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND p.prokind IN ('f','p')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass
      AND d.objid=p.oid AND d.deptype='e')
)
SELECT kind,jsonb_object_agg(item,info) AS items
FROM parts GROUP BY kind ORDER BY kind;
