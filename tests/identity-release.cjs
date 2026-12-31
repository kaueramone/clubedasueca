// Run only on a fresh isolated cluster. Exercise the exact hosted transaction.
'use strict'
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const {compose,api}=require('../supabase/maintenance/identity-release.cjs')
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const {restoreExtras}=require('./gli-schema-extra.cjs')
let stage='historical schema'
async function exercise(sql){
  await restoreExtras(sql)
  const def=async()=> (await sql`select pg_get_functiondef('public.expire_owner_inactive_games(integer)'::regprocedure) body`)[0].body
  const original=await def()
  const legacy=original.replace("'stake', v_game.stake, 'reason', 'owner_inactive', 'minutes', p_minutes",
    "'reason','owner_inactive','minutes',p_minutes")
  assert.notEqual(legacy,original)
  await sql.unsafe(legacy)
  const script=compose()
  const apply=(text=script)=>sql.begin(tx=>tx.unsafe(text).simple())
  const unchanged=async()=>{
    assert.equal(await def(),legacy)
    assert((await sql`select to_regclass('private.player_limits') is null
      and to_regprocedure('public.review_identity_document(uuid,uuid,text)') is null
      and not exists(select from information_schema.columns where table_schema='public' and table_name='games'
        and column_name='suspended_at') as ok`)[0].ok)
  }
  stage='drain gate'
  await sql`insert into public.games(status) values ('waiting')`
  await assert.rejects(apply(),/Open tables/)
  await unchanged()
  await sql`delete from public.games where status='waiting'`
  await sql.begin(async tx=>{
    await tx`lock table public.games in row exclusive mode`
    await assert.rejects(apply(),{code:'55P03'})
  })
  stage='rollback after final DDL'
  await assert.rejects(apply(script.replace('DO $verify$',()=>`REVOKE EXECUTE ON FUNCTION public.review_identity_document(uuid,uuid,text) FROM authenticated;
DO $verify$`)),/Unexpected rights/)
  await unchanged()
  stage='full release'
  await apply()
  assert.match(await def(),/'stake',v_game.stake,'reason','owner_inactive'/)
  await assert.rejects(apply(),/Unexpected baseline/)
  console.log('PASS isolated atomic release, open table, concurrent lock, rollback, expiry, 27 checks,',api.length,'RPCs and repeat')
  console.log('SHA256',createHash('sha256').update(script).digest('hex'))
}
withIsolatedPostgres(exercise,{identity:true,max:3}).catch(e=>{
  console.error('FAIL',stage,e.code,e.message?.slice(0,200),e.where?.slice(0,100))
  process.exitCode=1
})
