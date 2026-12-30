-- Catalogue identifiers only. No routine bodies, expressions, owners, trigger arguments or data rows.
WITH app AS (
  SELECT n.nspname::text AS ns,c.relname::text AS rel,c.oid
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal')
    AND c.relkind IN ('r','p','m','v','S')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_class'::regclass
      AND d.objid=c.oid AND d.deptype='e')
), identifiers AS (
  SELECT ns,rel AS object,'relation' AS kind,
    (SELECT jsonb_agg(a.attname ORDER BY a.attname COLLATE "C")
      FROM pg_catalog.pg_attribute a WHERE a.attrelid=app.oid AND a.attnum>0 AND NOT a.attisdropped) AS items
  FROM app
  UNION ALL
  SELECT n.nspname::text,p.proname::text,'routine',
    jsonb_agg(pg_catalog.oidvectortypes(p.proargtypes) ORDER BY pg_catalog.oidvectortypes(p.proargtypes) COLLATE "C")
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND p.prokind IN ('f','p')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_depend d WHERE d.classid='pg_proc'::regclass
      AND d.objid=p.oid AND d.deptype='e')
  GROUP BY n.nspname,p.proname
)
SELECT ns,kind,jsonb_object_agg(object,items) AS objects
FROM identifiers GROUP BY ns,kind ORDER BY ns,kind;
