// Local reproduction from versioned migration 097. No hosted routines executed.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const {restoreExtras}=require('./gli-schema-extra.cjs')
const candidate=process.argv.includes('--candidate')
const patch=fs.readFileSync(path.join(__dirname,candidate?'../supabase/migrations/20261230113900_expiry_audit.sql':'../supabase/maintenance/owner-expiry-audit.sql'),'utf8')
let stage='install'
async function exercise(sql){
  await restoreExtras(sql)
  const apply=tx=>tx.unsafe(patch).simple()
  const get=async tx=>(await tx`select pg_get_functiondef('public.expire_owner_inactive_games(integer)'::regprocedure) as def`)[0].def
  const original=await get(sql)
  const stake="'stake', v_game.stake, 'reason', 'owner_inactive', 'minutes', p_minutes"
  const legacy=original.replace(stake,"'reason','owner_inactive','minutes',p_minutes")
  assert.notEqual(legacy,original)
  stage='negative controls'
  if(candidate) {
    await sql.begin(apply)
    assert.equal(await get(sql),original)
    await assert.rejects(sql.begin(async tx=>{
      await tx.unsafe(legacy.replace("'owner_inactive','minutes'","'unrecognized','minutes'"))
      await apply(tx)
    }),{code:'P0001'})
  } else await assert.rejects(sql.begin(apply),{code:'P0001'})
  await sql.unsafe(legacy)
  await assert.rejects(sql.begin(async tx=>{
    await tx`grant execute on function public.expire_owner_inactive_games(integer) to authenticated`
    await apply(tx)
  }),{code:'P0001'})
  await assert.rejects(sql.begin(async tx=>{
    await apply(tx)
    assert.notEqual(await get(tx),legacy)
    throw Error('intentional rollback')
  }),/intentional rollback/)
  assert.equal(await get(sql),legacy)
  stage='accounts'
  const users=await sql`insert into auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    select gen_random_uuid(),'expiry-'||i||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Expiry'||i),now()
    from generate_series(1,3) i returning id`
  const ids=users.map(row=>row.id)
  const actor=(i,work)=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${ids[i]},true),set_config('request.jwt.claim.role','authenticated',true)`
    const [{r}]=await work(tx)
    return r
  })
  for(let i=0;i<3;i++)await actor(i,tx=>tx`select public.confirm_demo_eligibility('MZ',true) as r`)
  const create=i=>actor(i,tx=>tx`select public.process_create_game(${ids[i]},10) r`)
  const untouched=(await create(2)).game_id
  assert.ok(untouched)
  const expire=()=>sql.begin(async tx=>{
    await tx`set local role service_role`
    const [{r}]=await tx`select public.expire_owner_inactive_games(3) as r`
    return r.expired
  })
  const scenario=async patched=>{
    stage=patched?'after':'before'
    const game=(await create(0)).game_id
    assert.ok(game)
    const joined=await actor(1,tx=>tx`select public.process_join_game(${ids[1]},${game},NULL) r`)
    assert.ok(joined.success)
    await sql`update public.profiles set last_seen_at=now()-interval '5 minutes' where id=${ids[0]}`
    assert.equal(await expire(),1)
    assert.equal(await expire(),0)
    const rows=await sql`select details from public.audit_logs where action='expire_game' and entity_id=${game}`
    assert.equal(rows.length,1)
    assert.deepEqual(rows[0].details,{reason:'owner_inactive',minutes:3,...(patched?{stake:10}:{})})
    const [state]=await sql`select
      (select count(*)::int from public.transactions where reference_id=${game} and type='refund' and amount=10) as refunds,
      (select count(*)::int from public.wallets where user_id=any(${ids.slice(0,2)}::uuid[]) and balance=100) as restored,
      (select count(*)::int from public.games where id=${untouched} and status='waiting') as unaffected`
    assert.deepEqual({...state},{refunds:2,restored:2,unaffected:1})
    return {...state,expiryEvents:rows.length,stakeRecorded:patched}
  }
  const before=await scenario(false)
  stage='apply'
  await sql.begin(apply)
  const fixed=await get(sql)
  await sql.begin(apply)
  assert.equal(await get(sql),fixed)
  const after=await scenario(true)
  return {at:new Date().toISOString(),target:'local disposable PostgreSQL, synthetic accounts',
    productionChanged:false,before,after,rollbackVerified:true,idempotent:true,negativeChecks:2}
}
withIsolatedPostgres(exercise,{identity:true}).then(result=>console.log(JSON.stringify(result,null,2)))
  .catch(e=>{console.error('FAIL',stage,e.code||e.name,e.message.slice(0,160),e.stack?.match(/gli-owner-expiry\.cjs:(\d+)/)?.[1]);process.exitCode=1})
