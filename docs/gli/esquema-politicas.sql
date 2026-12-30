-- Read-only diagnostic when the aggregate policy fingerprint differs.
-- Returns policy labels and SHA-256 only, never expressions, roles or table rows.
WITH inspected AS (
  SELECT n.nspname||'.'||c.relname AS item,c.oid
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('public','private','dashboard_internal') AND c.relkind IN ('r','p')
), parts AS (
  SELECT item||'.'||p.polname AS item,
    jsonb_build_array(p.polpermissive,p.polcmd,
      (SELECT jsonb_agg(role_name ORDER BY role_name COLLATE "C") FROM (
        SELECT CASE WHEN r=0 THEN 'public' ELSE pg_get_userbyid(r)::text END AS role_name
        FROM unnest(p.polroles) r) names),
      pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) AS detail
  FROM inspected i JOIN pg_catalog.pg_policy p ON p.polrelid=i.oid
)
SELECT 'policies' AS kind,
  jsonb_object_agg(item,encode(sha256(convert_to(detail::text,'UTF8')),'hex')) AS items
FROM parts;
