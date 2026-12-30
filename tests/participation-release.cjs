// No external database, credentials, uploads or messages.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const { after, compose } = require('../supabase/maintenance/participation-release.cjs')

async function test(sql) {
  const script = await compose()
  const apply = (source = script) => sql.begin(tx => tx.unsafe(source).simple())
  const baseline = async () => {
    const [row] = await sql`SELECT
      to_regclass('private.participation_controls')::text AS controls,
      to_regclass('public.game_receipts')::text AS receipts,
      to_regnamespace('dashboard_internal')::text AS internal,
      has_function_privilege('authenticated','public.process_play_card(uuid,text,uuid)','execute') AS old_play`
    assert.deepEqual(row, { controls: null, receipts: null, internal: null, old_play: true })
  }
  await baseline()
  await sql`INSERT INTO public.games(status) VALUES('waiting')`
  await assert.rejects(apply(), /Open tables/)
  await baseline()
  await sql`DELETE FROM public.games WHERE status='waiting'`
  await sql.begin(async tx => {
    await tx`LOCK TABLE public.games IN ROW EXCLUSIVE MODE`
    await assert.rejects(apply(), { code: '55P03' })
  })
  // Simulate an incomplete grant at the very end. All previous DDL must roll back.
  const failed = script.replace('DO $verify$', () =>
    'REVOKE EXECUTE ON FUNCTION public.dashboard_heartbeat() FROM authenticated;\nDO $verify$')
  await assert.rejects(apply(failed), /Post-migration checks failed.*actividade/)
  await baseline()
  await apply()
  await assert.rejects(apply(), /Unexpected beta/)
  const [row] = await sql`SELECT
    has_function_privilege('authenticated','public.process_play_card(uuid,text,uuid)','execute') AS old_play,
    has_function_privilege('authenticated','public.process_play_card(uuid,text,uuid,timestamptz)','execute') AS new_play,
    (SELECT count(*)::int FROM public.games) AS games`
  assert.deepEqual(row, { old_play: false, new_play: true, games: 0 })
  console.log('PASS: open tables, concurrent lock, rollback, 27 checks, duplicate release, RPC grants')
  console.log('SHA256', createHash('sha256').update(script).digest('hex'))
}
withIsolatedPostgres(test, { max: 2, through: after, identity: true })
  .catch(error => { console.error(error.code, error.message, error.where); process.exitCode = 1 })
