-- Hosted Supabase, aggregate reads only. Does not read Vault values, HTTP content,
-- email addresses, object names, identity documents, balances or message text.
-- Exclude the incomplete minute. pg_net rows cannot establish the exact caller.
WITH boundaries AS (
  SELECT date_trunc('minute',now()) AS until_ts,
         date_trunc('minute',now()) - interval '10 minutes' AS since_ts
), jobs AS (
  SELECT j.jobid,
         CASE WHEN j.command ILIKE '%trigger_turn_watchdog(%' THEN 'watchdog'
              WHEN j.command ILIKE '%expire_stale_games(%' THEN 'expiry'
              WHEN j.command ILIKE '%expire_owner_inactive_games(%' THEN 'owner'
              ELSE 'other' END AS task,
         j.schedule='* * * * *' AS every_minute
  FROM cron.job j WHERE j.active
), history AS (
  SELECT task, every_minute, count(d.runid)::int AS runs,
    count(*) FILTER(WHERE d.status='succeeded')::int AS succeeded,
    count(DISTINCT date_trunc('minute', d.start_time))::int AS minutes
  FROM jobs j CROSS JOIN boundaries b LEFT JOIN cron.job_run_details d
    ON d.jobid=j.jobid AND d.start_time >= b.since_ts AND d.start_time < b.until_ts
  GROUP BY j.jobid,task,every_minute
), responses AS (
  SELECT count(*)::int AS total,
    count(*) FILTER(WHERE status_code=200 AND timed_out IS NOT TRUE AND error_msg IS NULL)::int AS ok,
    count(DISTINCT date_trunc('minute', created))::int AS minutes
  FROM net._http_response CROSS JOIN boundaries b WHERE created>=b.since_ts AND created<b.until_ts
)
SELECT clock_timestamp() AS measured_at, b.since_ts, b.until_ts,
  current_setting('server_version') AS database_version,
  (SELECT jsonb_agg(to_jsonb(h) ORDER BY task) FROM history h) AS tasks,
  (SELECT to_jsonb(r) FROM responses r) AS http_aggregate,
  (SELECT count(DISTINCT name)::int FROM vault.secrets WHERE name IN
    ('app_base_url','app_cron_secret','app_community_webhook_secret')) AS vault_references,
  (SELECT count(*)::int FROM supabase_migrations.schema_migrations) AS migration_count,
  (SELECT max(version) FROM supabase_migrations.schema_migrations) AS latest_migration,
  (SELECT count(*)::int FROM public.games WHERE status IN ('waiting','playing')) AS open_tables,
  (SELECT count(*)::int FROM storage.buckets) AS buckets,
  (SELECT count(*)::int FROM storage.objects) AS objects,
  (SELECT count(*)::int FROM storage.objects o JOIN storage.buckets s ON s.id=o.bucket_id
     WHERE NOT s.public) AS private_objects,
  (SELECT count(*)::int FROM storage.objects WHERE metadata IS NULL OR NOT
     (metadata ? 'eTag' AND metadata ? 'size')) AS missing_metadata
FROM boundaries b;
