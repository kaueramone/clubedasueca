// Standalone PGlite compatibility check for the optional document schema.
// tests/fixtures/identity contains exact SQL copies from codex/blinkid-trial
// at 0e742432c16f9b83ba2052e4055846bd182a9683, under supabase/migrations.
// Shared with the disposable loopback test. No files are uploaded or sent to OCR.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const { installGameSchema } = require('./database-schema.cjs');

const db = new PGlite();
const execFile = file => db.exec(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'));
const rows = async sql => (await db.query(sql)).rows;
const scalar = async sql => {
  const result = await rows(sql);
  assert.equal(result.length, 1, sql);
  return Object.values(result[0])[0];
};
const denied = (sql, code = '42501', message) =>
  assert.rejects(rows(sql), message ? { code, message } : { code }, sql);

const owner = '30000000-0000-0000-0000-000000000001';
const other = '30000000-0000-0000-0000-000000000002';
const admin = '30000000-0000-0000-0000-000000000003';
const doc = 'public.profile_identity_documents';
const objects = "storage.objects WHERE bucket_id='identity-documents'";
const deposit = `SELECT public.process_deposit('${owner}',50)`;
const confirm = "SELECT public.confirm_demo_eligibility('MZ',true)";

async function actor(uid, aal = 'aal1', role = 'authenticated') {
  await db.exec(`RESET ROLE;
    SET ROLE ${role};
    SELECT set_config('request.jwt.claim.sub','${uid ?? ''}',false),
      set_config('request.jwt.claim.role','${role}',false),
      set_config('request.jwt.claims','{"aal":"${aal}"}',false);`);
}

async function main() {
  await installGameSchema(sql => db.exec(sql), { pglite: true });
  await execFile('supabase/storage_setup.sql');
  for (const name of [
    '20261013074321_profile_identity_documents',
    '20261013082110_gemini_identity_extraction',
    '20261013093827_document_credit_eligibility',
  ]) await execFile(`tests/fixtures/identity/${name}.sql`);

  // Simulate a pre-existing account and a private record before the review.
  await db.exec(`
    INSERT INTO auth.users VALUES
      ('${owner}','holder@example.invalid','{"birth_date":"1990-01-01","full_name":"Fixture Holder"}',now()),
      ('${other}','peer@example.invalid','{"birth_date":"1990-01-01","full_name":"Fixture Peer"}',now()),
      ('${admin}','admin@example.invalid','{"birth_date":"1990-01-01","full_name":"Fixture Admin"}',now());
    UPDATE public.profiles SET role='admin' WHERE id='${admin}';
    INSERT INTO ${doc} (user_id,full_name,document_number,birth_date,expiry_date,
      front_path,back_path,consent_version,photo_present)
    VALUES ('${owner}','Fixture Holder','DEMO-ONLY','1990-01-01',current_date+365,
      '${owner}/test/front.jpg','${owner}/test/back.jpg','bi-storage-gemini-2026-10-13',true);
    INSERT INTO storage.objects(bucket_id,name) VALUES
      ('identity-documents','${owner}/test/front.jpg'),('identity-documents','${owner}/test/back.jpg');`);

  // Deliberately apply participation controls AFTER the October review and MFA.
  for (const name of [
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
  ]) await execFile(`supabase/migrations/${name}.sql`);

  assert.equal(await scalar("SELECT public FROM storage.buckets WHERE id='identity-documents'"), false);
  assert.equal(await scalar(`SELECT count(*)::int FROM ${objects}`), 2);
  assert.equal(await scalar(`SELECT authenticity_verified FROM ${doc}`), false);
  await actor(null, 'aal1', 'anon');
  await denied(`SELECT * FROM ${doc}`);
  await denied('SELECT public.identity_credit_status()');
  assert.equal((await rows(`SELECT * FROM ${objects}`)).length, 0);

  await actor(other, 'aal2');
  await rows(confirm);
  assert.equal((await rows(`SELECT * FROM ${doc}`)).length, 0);
  assert.equal((await rows(`SELECT * FROM ${objects}`)).length, 0);
  await denied(`SELECT public.process_deposit('${other}',50)`, 'P0001', /^IDENTITY_REQUIRED:/);
  await denied(deposit);
  await denied(`SELECT public.claim_identity_extraction('${owner}')`);
  await denied('SELECT * FROM private.identity_extraction_limits');
  const profile = await scalar(`SELECT to_jsonb(p) FROM public.public_profiles p WHERE id='${owner}'`);
  assert.deepEqual(Object.keys(profile).sort(), ['avatar_url','id','username']);

  await actor(owner);
  assert.equal(await scalar(`SELECT document_number FROM ${doc}`), 'DEMO-ONLY');
  assert.equal((await rows(`SELECT * FROM ${objects}`)).length, 0);
  await denied(`UPDATE ${doc} SET photo_present=false`);
  await denied(`DELETE FROM ${doc}`);
  await denied(`INSERT INTO storage.objects(bucket_id,name) VALUES('identity-documents','${owner}/test/other.jpg')`);
  assert.equal(await scalar('SELECT public.identity_credit_status()'), null);
  await denied(deposit, '42501', /Participação indisponível/);
  await rows(confirm);
  assert.equal((await scalar(deposit)).new_balance, 150);
  await denied(`SELECT public.process_deposit('${owner}',50.25)`, 'P0001', /inteiros/);

  await actor(null, 'aal1', 'service_role');
  await rows(`UPDATE ${doc} SET expiry_date=current_date-2 WHERE user_id='${owner}'`);
  await actor(owner);
  await denied(deposit, 'P0001', /IDENTITY_REQUIRED: Documento expirado/);
  await actor(null, 'aal1', 'service_role');
  await rows(`UPDATE ${doc} SET expiry_date=current_date+365 WHERE user_id='${owner}'`);
  await actor(owner);
  await rows('SELECT public.self_exclude_demo(7)');
  await rows(confirm);
  assert.equal(await scalar('SELECT public.identity_credit_status()'), null);
  await denied(deposit, '42501', /Participação indisponível/);
  await denied(`SELECT public.process_create_game('${owner}',10)`);
  assert.equal(Number(await scalar('SELECT balance FROM public.wallets')), 150);
  assert.equal(await scalar("SELECT count(*)::int FROM public.transactions WHERE type='deposit'"), 1);

  await actor(admin);
  assert.equal(await scalar('SELECT public.is_admin()'), false);
  assert.equal((await rows(`SELECT * FROM ${doc}`)).length, 0);
  await denied('SELECT * FROM public.admin_participation_controls()');
  await actor(admin, 'aal2');
  assert.equal(await scalar('SELECT public.is_admin()'), true);
  assert.equal(await scalar(`SELECT user_id FROM ${doc}`), owner);
  assert.equal(await scalar(`SELECT excluded_until>now() FROM public.admin_participation_controls() WHERE user_id='${owner}'`), true);
  assert.equal((await rows(`SELECT * FROM ${objects}`)).length, 0);
  await denied(`UPDATE ${doc} SET photo_present=false`);
  console.log('PASS isolated identity schema, combined credit controls, private BI records and storage, admin MFA');
}

main().catch(error => {
  console.error('FAIL', error.stack, error.where ?? '');
  process.exitCode = 1;
}).finally(() => db.close());
