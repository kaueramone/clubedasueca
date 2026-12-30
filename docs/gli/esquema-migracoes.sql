-- Hosted migration history only. No statements, authors, settings, names or row contents are returned.
WITH history AS (
  SELECT version::text AS v,name::text AS n FROM supabase_migrations.schema_migrations
), phases AS (
  SELECT count(*)::int AS recorded,
    count(*) FILTER (WHERE n IN ('profile_identity_documents','gemini_identity_extraction',
      'document_credit_eligibility'))::int AS identity_entries,
    count(DISTINCT n) FILTER (WHERE n IN ('profile_identity_documents','gemini_identity_extraction',
      'document_credit_eligibility'))::int AS identity_names,
    count(*) FILTER (WHERE n='security_review' AND v='20261027220053')::int AS security_entries,
    count(*) FILTER (WHERE n='admin_mfa' AND v='20261027221119')::int AS mfa_entries,
    count(*) FILTER (WHERE n='participation_multiplayer_and_support')::int AS release_entries,
    count(*) FILTER (WHERE n='isolate_authenticated_routines' AND v='20261230102254')::int AS isolation_entries,
    count(*) FILTER (WHERE v>'20261230102254')::int AS later_entries,
    min(v) FILTER (WHERE n='participation_multiplayer_and_support') AS grouped_version
  FROM history
)
SELECT recorded,identity_entries,identity_names,security_entries,mfa_entries,release_entries,
  isolation_entries,later_entries,coalesce(grouped_version>'20261027221119'
    AND grouped_version<'20261230102254',false) AS grouped_release_in_order
FROM phases;
