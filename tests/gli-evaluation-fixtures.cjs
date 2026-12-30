// Exercise the assessment isolation and revocation without a Docker project, browser or real credentials.
'use strict'
const {randomUUID,randomBytes}=require('node:crypto')
const assert=require('node:assert/strict')
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const {installCandidateMigrations}=require('./database-schema.cjs')
const {empty,issue,revoke,localFetch}=require('./gli-evaluation.cjs')
let stage='setup'
async function main(sql) {
  assert.throws(()=>localFetch('https://example.invalid'))
  assert.throws(()=>localFetch('http://127.0.0.1:56742'))
  await assert.rejects(empty(sql))
  await sql.begin(tx=>installCandidateMigrations(source=>
    tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()))
  await sql`ALTER TABLE auth.users ADD COLUMN raw_app_meta_data jsonb,ADD COLUMN banned_until timestamptz`
  await sql`CREATE TABLE auth.sessions(user_id uuid REFERENCES auth.users(id))`
  await empty(sql)
  const batch=randomBytes(12).toString('hex')
  const accounts=new Map()
  const admin={createUser:async ({email,user_metadata,app_metadata,email_confirm,password})=>{
    const id=randomUUID()
    assert(email.endsWith('@example.invalid'))
    assert(email_confirm && password.length>=32)
    assert.equal(app_metadata.sueca_evaluation,batch)
    assert(!accounts.has(email))
    await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at,raw_app_meta_data)
      VALUES(${id},${email},${sql.json(user_metadata)},now(),${sql.json(app_metadata)})`
    accounts.set(email,id)
    return {data:{user:{id,email,app_metadata}}}
  }}
  const login=async ({email})=>{
    const id=accounts.get(email)
    await sql`INSERT INTO auth.sessions(user_id) VALUES(${id})`
    return {user:{id},access_token:'synthetic',refresh_token:'synthetic'}
  }
  stage='fixtures'
  const issued=await issue(sql,admin,login,batch)
  assert.equal(issued.length,6)
  assert.equal(issued.filter(a=>a.reviewer).length,2)
  await assert.rejects(issue(sql,admin,login,batch))
  const admitted=(a,aal)=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${a.id},true),
      set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
    return (await tx`select public.is_admin() allowed`)[0].allowed
  })
  for(const item of issued) {
    assert.equal(await admitted(item,'aal1'),false)
    assert.equal(await admitted(item,'aal2'),item.reviewer)
  }
  stage='revocation guards'
  await assert.rejects(revoke(sql,randomBytes(12).toString('hex')))
  const outsider=randomUUID()
  await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    VALUES(${outsider},'someone@example.invalid','{"birth_date":"1990-01-01","full_name":"Outra pessoa"}'::jsonb,now())`
  await sql`INSERT INTO auth.sessions(user_id) VALUES(${outsider})`
  await sql`UPDATE auth.users SET raw_app_meta_data=jsonb_build_object('sueca_evaluation',${batch}::text)
    WHERE id=${outsider}`
  await assert.rejects(revoke(sql,batch))
  assert.equal(await admitted(issued[4],'aal2'),true)
  await sql`UPDATE auth.users SET raw_app_meta_data=NULL WHERE id=${outsider}`
  stage='revoke and rerun'
  assert.equal(await revoke(sql,batch),6)
  assert.equal(await revoke(sql),6)
  for(const item of issued) assert.equal(await admitted(item,'aal2'),false)
  const sessions=await sql`SELECT u.id FROM auth.users u JOIN auth.sessions s ON s.user_id=u.id
    JOIN profiles p ON p.id=u.id WHERE NOT p.is_banned AND u.banned_until IS NULL`
  assert.deepEqual(sessions.map(s=>s.id),[outsider])
  assert.equal((await sql`SELECT * FROM public.profile_identity_documents`).length,0)
  return {target:'isolated-postgres',authTransport:'mock',players:4,reviewers:2,revoked:6,otherUserUnaffected:true}
}
withIsolatedPostgres(main,{identity:true}).then(report=>console.log(JSON.stringify(report))).catch(error=>{
  console.error('FAIL',stage,error.name,error.code,error.message?.slice(0,100))
  process.exitCode=1
})
