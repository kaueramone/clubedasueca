// Supabase fixtures shared by the PGlite regression tests and the native PG load test.
// No external auth, object store, cron jobs, webhooks or secrets.
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const migration = name => read(`supabase/migrations/${name}.sql`);

async function installGameSchema(exec, { pglite = false, localSupabase = false } = {}) {
  if (!localSupabase) await exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb,email_confirmed_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('request.jwt.claim.role',true) $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    GRANT USAGE ON SCHEMA public,auth TO anon,authenticated,service_role;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon,authenticated,service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO anon,authenticated;
    GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO anon,authenticated;
    CREATE PUBLICATION supabase_realtime;
    CREATE SCHEMA extensions;
  `);
  let schema = read('src/lib/supabase/schema.sql');
  if (pglite) {
    // PGlite exercises deck logic only. Native PostgreSQL uses the real extensions.
    schema = schema.replace('CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
      () => 'CREATE FUNCTION public.uuid_generate_v4() RETURNS uuid LANGUAGE sql AS $$ SELECT gen_random_uuid() $$;');
    await exec(`CREATE FUNCTION extensions.gen_random_bytes(n integer) RETURNS bytea LANGUAGE sql VOLATILE AS $$
      SELECT decode(replace(gen_random_uuid()::text,'-',''),'hex') $$;`);
  } else {
    await exec('CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;');
  }
  await exec(schema);
  await exec(read('supabase/admin_schema.sql'));
  for (const name of [
    '001_audit_logs','002_financial_rpc','003_game_scoring','010_bonuses','020_affiliates','030_banners','040_crm',
    '050_cms','060_live_chat','070_profile_updates','080_friends_chat','085_chat_search_and_affiliates','086_banners_rls_fix',
    '087_game_leave_and_cancel','090_create_banners_bucket','091_global_chat','092_table_invites','093_realtime_games_and_invite_team','094_single_session',
    '098_process_play_card','099_deal_in_join','101_global_messages_realtime_rls','102_rake20_mzn_limits','103_hide_opponent_hands_rls',
    '104_fix_rls_recursion','105_fix_draw_rake_audit_and_audit_insert_policy',
  ]) await exec(migration(name));
  // Local equivalents of the schema changes in 095–097, without pg_cron or pg_net.
  await exec(`ALTER TABLE public.games ADD COLUMN turn_started_at timestamptz DEFAULT now();
    CREATE INDEX idx_games_status_created ON public.games(status,created_at);
    CREATE INDEX idx_games_playing_turn ON public.games(status,turn_started_at);
    ALTER TABLE public.profiles ADD COLUMN last_seen_at timestamptz;
    CREATE FUNCTION public.touch_last_seen() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ UPDATE public.profiles SET last_seen_at=now() WHERE id=auth.uid() $$;`);
  for (const name of [
    '106_beta_security_and_game_contract','107_support_integrity','108_review_accounting_and_admin',
    '20261010120123_support_reopenable_status','20261010122011_responsive_banner_templates',
    '20261010153401_secure_table_chat_and_server_clock','20261010153805_cryptographic_online_shuffle',
    '20261010163638_community_bot_message_length','20261010165010_community_knowledge_admin',
    '20261010165013_enforce_mzn_wallet_currency','20261010191149_enforce_online_turn_deadline',
  ]) await exec(migration(name));
}

// The historical order is intentional. Upgrade tests can stop at an exact
// migration (inclusive), then resume after it without replaying setup.
async function installCurrentMigrations(exec, { identity = false, through, after, onApplied } = {}) {
  const names = [
    '20261027220053_security_review',
    '20261027221119_admin_mfa',
    '20261011153404_prelicense_participation_controls',
    '20261229162624_multiplayer_lobby',
    '20261229162734_certification_controls',
    '20261229164405_random_table_offers',
    '20261229170858_fair_play_triage',
    '20261229171124_completed_trick_snapshot',
    '20261229171441_private_realtime_delivery',
    '20261229174800_invite_deadlines',
    '20261229175804_expected_turn',
    '20261229181100_turn_clock_after_locks',
    '20261229204000_single_game_start',
    '20261229220300_validate_deck',
    '20261229220500_offer_expiry',
    '20261229221500_support_reassignment',
    '20261229222000_serialize_beta_pause',
    '20261229222200_support_resolution',
    '20261229231000_waiting_pause',
    '20261230102254_isolate_authenticated_routines',
  ];
  const boundary = name => {
    const index = names.indexOf(name);
    if (index < 0) throw new RangeError('Unknown migration boundary');
    return index + 1;
  };
  const start = after === undefined ? 0 : boundary(after);
  const end = through === undefined ? names.length : boundary(through);
  if (end < start) throw new RangeError('Migration boundaries are reversed');
  if (!start) {
    await exec(read('supabase/storage_setup.sql'));
    if (identity) {
      for (const name of ['20261013074321_profile_identity_documents','20261013082110_gemini_identity_extraction',
        '20261013093827_document_credit_eligibility']) await exec(read('tests/fixtures/identity/'+name+'.sql'));
    }
  }
  for (const name of names.slice(start, end)) {
    const source = migration(name);
    await exec(source);
    onApplied?.(name, source);
  }
}

// Baseline fixtures remain available for exact upgrade/rollback regression tests.
const candidateNames = [
  '20261230113500_player_limits',
  '20261230113600_game_interruptions',
  '20261230113700_fair_play_reports',
  '20261230113800_identity_admission',
  '20261230113900_expiry_audit',
];
async function installCandidateMigrations(exec) {
  for (const name of candidateNames) await exec(migration(name));
}
module.exports = { installGameSchema, installCurrentMigrations, installCandidateMigrations, candidateNames };
