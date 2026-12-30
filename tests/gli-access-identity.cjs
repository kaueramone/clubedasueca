// Optional identity deployment, independent from the standard beta test.
// Only metadata from fictitious records, no upload, provider or image.
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { installGameSchema, installCurrentMigrations } = require('./database-schema.cjs');

module.exports = async function identityCheck() {
  const db = new PGlite();
  const id = '40000000-0000-0000-0000-000000000001';
  const exec = sql => db.exec(sql);
  const client = () => exec(`SET ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub','${id}',false),
           set_config('request.jwt.claim.role','authenticated',false);`);
  const owner = statement => exec('RESET ROLE; ' + statement);
  const query = async sql => (await db.query(sql)).rows[0].r;
  const credit = () => query(`SELECT public.process_deposit('${id}',50) r`);
  const balance = async () => Number(await query('SELECT balance r FROM public.wallets'));
  const confirm = () => query("SELECT public.confirm_demo_eligibility('MZ',true) r");
  const required = () => assert.rejects(credit(), { code: 'P0001', message: /^IDENTITY_REQUIRED:/ });
  try {
    await installGameSchema(exec, { pglite: true });
    await installCurrentMigrations(exec, { identity: true });
    await exec(`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
      VALUES ('${id}','access@example.invalid','{"birth_date":"1990-01-01","full_name":"Fixture Holder"}',now())`);
    await client();
    await confirm();
    await required();
    // The local optional document rule only covers adding demo credits.
    const table = await query(`SELECT public.process_create_game('${id}',10) r`);
    assert(table.success);
    assert((await query(`SELECT public.process_cancel_game('${id}','${table.game_id}') r`)).cancelled);
    await owner(`INSERT INTO public.profile_identity_documents
      (user_id,full_name,document_number,birth_date,expiry_date,front_path,back_path,consent_version,photo_present)
      VALUES ('${id}','Fixture Holder','DEMO-ONLY','1990-01-01',current_date+365,
        '${id}/test/front.jpg','${id}/test/back.jpg','bi-storage-gemini-2026-10-13',true)`);
    const invalid = [
      "expiry_date=current_date-2",
      "expiry_date=current_date+365, photo_present=false",
      "photo_present=true, birth_date=(current_date-interval '17 years')::date",
      "birth_date='1990-01-01', full_name='Different Holder'",
    ];
    for (const fields of invalid) {
      await owner('UPDATE public.profile_identity_documents SET ' + fields);
      await client();
      await required();
      assert.equal(await balance(), 100);
    }
    await owner("UPDATE public.profile_identity_documents SET full_name='Fixture Holder'; UPDATE private.app_config SET mode='paused'");
    await client();
    assert.equal(await query('SELECT public.identity_credit_status() r'), null);
    await assert.rejects(credit(), { code: 'P0001', message: /Créditos de teste indisponíveis/ });
    await owner("UPDATE private.app_config SET mode='beta'");
    await client();
    assert.equal((await credit()).new_balance, 150);
    await query('SELECT public.self_exclude_demo(7) r');
    await confirm();
    await assert.rejects(credit(), { code: '42501' });
    assert.equal(await balance(), 150);
    assert.equal(await query("SELECT count(*)::int r FROM transactions WHERE type='deposit'"), 1);
    return { engine: 'PGlite', metadataOnly: true, upload: false, requiredForAdditionalCredits: true,
      existingCreditEntryWithoutDocument: true, missingRejected: true, invalidMetadataRejections: invalid.length,
      platformPauseRejected: true, exclusionRejected: true, creditsPostedAfterResume: 50, deposits: 1 };
  } finally {
    await db.close();
  }
};
