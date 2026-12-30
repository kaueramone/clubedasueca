-- Structural flags and fingerprints only. Excludes comments, bodies as text, trigger arguments and settings.
WITH app AS (
  SELECT n.nspname||'.'||c.relname AS item,c.oid,c.relrowsecurity,c.relforcerowsecurity,c.relreplident
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND c.relkind IN ('r','p','m','v','S')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_class'::regclass
      AND d.objid=c.oid AND d.deptype='e')
), parts AS (
  SELECT 'flags' AS kind,item,jsonb_build_array(relrowsecurity,relforcerowsecurity,relreplident) AS info
  FROM app
  UNION ALL
  SELECT 'trigger',item||'.'||t.tgname,jsonb_build_array(t.tgenabled)
  FROM app JOIN pg_catalog.pg_trigger t ON t.tgrelid=app.oid WHERE NOT t.tgisinternal
  UNION ALL
  SELECT 'routine',n.nspname||'.'||p.proname||'/'||p.pronargs,
    to_jsonb(encode(sha256(convert_to(replace(pg_get_functiondef(p.oid),E'\r\n',E'\n'),'UTF8')),'hex'))
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND p.prokind IN ('f','p')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass
      AND d.objid=p.oid AND d.deptype='e')
)
SELECT kind,jsonb_object_agg(item,info) AS items
FROM parts GROUP BY kind ORDER BY kind;
