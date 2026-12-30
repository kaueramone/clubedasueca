-- One read-only statement. No application rows, provider settings, source text or names in the result.
-- Compare PostgreSQL 17 with public visible and private/dashboard_internal outside the search path.
WITH app AS (
  SELECT c.oid, n.nspname::text AS ns, c.relname::text AS rel,
         c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relreplident, c.reloptions
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal')
    AND c.relkind IN ('r','p','m','v','S')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_class'::regclass
      AND d.objid=c.oid AND d.deptype='e')
), fn AS (
  SELECT p.oid,n.nspname::text AS ns,p.proname::text AS fnname,p.prosecdef,
         pg_catalog.oidvectortypes(p.proargtypes) AS args,
         pg_catalog.pg_get_function_arguments(p.oid) AS params,
         pg_catalog.pg_get_function_result(p.oid) AS result,
         p.provolatile,p.proisstrict,p.proleakproof,p.proconfig,p.proparallel
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND p.prokind IN ('f','p')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass
      AND d.objid=p.oid AND d.deptype='e')
), roles AS (
  SELECT unnest(ARRAY['anon','authenticated','service_role']::name[]) AS role
), parts AS (
  SELECT 'relations' AS section, jsonb_build_array(ns,rel) AS ident,
    jsonb_build_array(relkind,relrowsecurity,relforcerowsecurity,relreplident,reloptions) AS detail
  FROM app
  UNION ALL
  SELECT 'views', jsonb_build_array(ns,rel), jsonb_build_array(pg_get_viewdef(oid))
  FROM app WHERE relkind IN ('v','m')
  UNION ALL
  SELECT 'relation_grants', jsonb_build_array(ns,rel,role),
    jsonb_build_array(has_table_privilege(role,oid,'SELECT'),has_table_privilege(role,oid,'INSERT'),
      has_table_privilege(role,oid,'UPDATE'),has_table_privilege(role,oid,'DELETE'),
      has_table_privilege(role,oid,'TRUNCATE'),has_table_privilege(role,oid,'TRIGGER'),
      has_table_privilege(role,oid,'REFERENCES'))
  FROM app CROSS JOIN roles WHERE relkind<>'S'
  UNION ALL
  SELECT 'columns',jsonb_build_array(ns,rel,a.attname),
    jsonb_build_array(format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,a.attgenerated)
  FROM app JOIN pg_catalog.pg_attribute a ON a.attrelid=app.oid
  WHERE a.attnum>0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'defaults',jsonb_build_array(ns,rel,a.attname),
    jsonb_build_array(pg_get_expr(d.adbin,d.adrelid))
  FROM app JOIN pg_catalog.pg_attrdef d ON d.adrelid=app.oid
    JOIN pg_catalog.pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
  UNION ALL
  SELECT 'constraints',jsonb_build_array(ns,rel,c.conname),
    jsonb_build_array(c.contype, c.convalidated, pg_get_constraintdef(c.oid))
  FROM app JOIN pg_catalog.pg_constraint c ON c.conrelid=app.oid
  UNION ALL
  SELECT 'indexes',jsonb_build_array(ns,rel,c.relname),
    jsonb_build_array(i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid))
  FROM app JOIN pg_catalog.pg_index i ON i.indrelid=app.oid
    JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
  UNION ALL
  SELECT CASE WHEN ns='storage' THEN 'storage_policies' ELSE 'policies' END,
    jsonb_build_array(ns,rel,p.polname),
    jsonb_build_array(p.polpermissive,p.polcmd,
      (SELECT jsonb_agg(role_name ORDER BY role_name COLLATE "C") FROM (
        SELECT CASE WHEN r=0 THEN 'public' ELSE pg_get_userbyid(r)::text END AS role_name
        FROM unnest(p.polroles) r) names),
      pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid))
  FROM (SELECT oid,ns,rel FROM app UNION ALL
    SELECT to_regclass('storage.objects')::oid,'storage','objects') tables
    JOIN pg_catalog.pg_policy p ON p.polrelid=tables.oid
  UNION ALL
  SELECT CASE WHEN ns='auth' THEN 'auth_triggers' ELSE 'triggers' END,
    jsonb_build_array(ns,rel,t.tgname),jsonb_build_array(t.tgenabled,pg_get_triggerdef(t.oid))
  FROM (SELECT oid,ns,rel FROM app UNION ALL
    SELECT to_regclass('auth.users')::oid,'auth','users') tables
    JOIN pg_catalog.pg_trigger t ON t.tgrelid=tables.oid
  WHERE NOT t.tgisinternal AND (ns<>'auth' OR t.tgfoid IN (SELECT oid FROM fn))
  UNION ALL
  SELECT 'enums',jsonb_build_array(n.nspname,t.typname),jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)
  FROM pg_catalog.pg_enum e JOIN pg_catalog.pg_type t ON t.oid=e.enumtypid
    JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal')
  GROUP BY n.nspname,t.typname
  UNION ALL
  SELECT 'routine_contracts',jsonb_build_array(ns,fnname,args),
    jsonb_build_array(params,result,prosecdef,provolatile,proisstrict,proleakproof,proparallel,proconfig)
  FROM fn
  UNION ALL
  SELECT 'routine_grants',jsonb_build_array(ns,fnname,args),
    jsonb_build_array(has_function_privilege('anon',oid,'EXECUTE'),
      has_function_privilege('authenticated',oid,'EXECUTE'),has_function_privilege('service_role',oid,'EXECUTE'))
  FROM fn
  UNION ALL
  SELECT 'routine_bodies',jsonb_build_array(ns,fnname,args),
    jsonb_build_array(replace(pg_get_functiondef(oid),E'\r\n',E'\n'))
  FROM fn
  UNION ALL
  SELECT 'realtime',jsonb_build_array(pubname,schemaname,tablename),
    jsonb_build_array((SELECT jsonb_agg(a ORDER BY a COLLATE "C") FROM unnest(attnames) a),rowfilter)
  FROM pg_catalog.pg_publication_tables
  WHERE pubname='supabase_realtime' AND schemaname IN ('public','private','dashboard_internal')
), catalogue AS (
  SELECT unnest(ARRAY['relations','views','relation_grants','columns','defaults','constraints','indexes',
    'policies','storage_policies','triggers','auth_triggers','enums','routine_contracts',
    'routine_grants','routine_bodies','realtime']) AS section
)
SELECT section, count(ident)::int AS objects,
  encode(sha256(convert_to(coalesce(string_agg(jsonb_build_array(ident,detail)::text,E'\n'
    ORDER BY ident::text COLLATE "C"),''),'UTF8')),'hex') AS sha256
FROM catalogue LEFT JOIN parts USING(section)
GROUP BY section ORDER BY section COLLATE "C";
