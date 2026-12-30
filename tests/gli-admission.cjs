// Disposable Postgres only. No Supabase credentials or personal data.
const {withIsolatedPostgres}=require('./isolated-postgres.cjs')
const {installCandidateMigrations}=require('./database-schema.cjs')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
let stage='install'
const install=sql=>sql.begin(tx=>installCandidateMigrations(source=>
  tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()))
async function exercise(sql){
  const ids=Array.from({length:7},()=>randomUUID())
  const revision=[]
  const actor=(i,work,aal='aal2')=>sql.begin(async tx=>{
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${ids[i]},true),set_config('request.jwt.claim.role','authenticated',true),
      set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
    return work(tx)
  })
  for(const [i,id] of ids.entries()){
    await sql`insert into auth.users values(${id},${'demo'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Teste Local'+String.fromCharCode(65+i)}::text),now())`
    await actor(i,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`,'aal1')
  }
  await sql`update public.profiles set role='admin' where id=any(${ids.slice(5)}::uuid[])`
  const create=(i,aal)=>actor(i,tx=>tx`select public.process_create_game(${ids[i]},10) r`,aal)
  const credit=(i,aal)=>actor(i,tx=>tx`select public.process_deposit(${ids[i]},50)`,aal)
  const status=(i,aal)=>actor(i,async tx=>(await tx`select public.identity_credit_status() value`)[0].value,aal)
  const review=(i,decision='confirmed',j=5,aal='aal2',rev=revision[i])=>actor(j,tx=>
    tx`select public.review_identity_document(${ids[i]},${rev},${decision})`,aal)
  const submit=async(i,number,expiry='2099-12-31',dob='1990-01-01',file=true)=>{
    const rev=revision[i]=randomUUID(),front=ids[i]+'/'+rev+'/front.jpg'
    if(file)await sql`insert into storage.objects(bucket_id,name) values('identity-documents',${front})`
    await sql`insert into public.profile_identity_documents(user_id,revision,full_name,document_number,birth_date,
      expiry_date,country,document_type,source,front_path,consent_version)
      select id,${rev},full_name,${number},${dob},${expiry},'MOZ','passport','manual_submission',
        ${front},'manual-review-v1' from public.profiles where id=${ids[i]}
      on conflict(user_id) do update set revision=excluded.revision,document_number=excluded.document_number,
        birth_date=excluded.birth_date,expiry_date=excluded.expiry_date,front_path=excluded.front_path`
  }
  stage='drain gate'
  const game=(await create(0))[0].r.game_id
  await assert.rejects(install(sql),/Drain all open tables/)
  await actor(0,tx=>tx`select public.process_cancel_game(${ids[0]},${game})`)
  await install(sql)
  stage='missing document'
  await assert.rejects(create(0),{code:'P7120'})
  await assert.rejects(credit(0),/IDENTITY_REQUIRED/)
  await submit(0,'TES-001')
  await submit(1,'tes / 001')
  await submit(5,'ADMIN01')
  stage='independence and RLS'
  await assert.rejects(review(5),{code:'42501'})
  await assert.rejects(review(0,'confirmed',1),{code:'42501'})
  await assert.rejects(review(0,'confirmed',5,'aal1'),{code:'42501'})
  const read=(i,aal)=>actor(i,tx=>tx`select user_id from public.profile_identity_documents`,aal)
  assert.equal((await read(0,'aal1')).length,0)
  assert.equal((await read(5,'aal1')).length,0)
  assert.equal((await read(5)).length,3)
  assert.deepEqual((await read(1)).map(r=>r.user_id),[ids[1]])
  await assert.rejects(actor(0,tx=>tx`update public.profile_identity_documents set review_status='approved'`),{code:'42501'})
  await assert.rejects(create(0),{code:'P7120'})
  stage='concurrent normalized number'
  const results=await Promise.allSettled([review(0),review(1,'confirmed',6)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const rejected=results.findIndex(r=>r.status==='rejected')
  assert.equal(results[rejected].reason.code,'P7124')
  const ok=1-rejected
  await assert.rejects(create(rejected),{code:'P7120'})
  await assert.rejects(credit(ok,'aal1'),/IDENTITY_REQUIRED/)
  await assert.rejects(create(ok,'aal1'),{code:'P7120'})
  await assert.rejects(review(ok),{code:'P7121'})
  assert.equal(await status(ok),null)
  await credit(ok)
  const [{r}]=await create(ok)
  await assert.rejects(actor(rejected,tx=>tx`select public.process_join_game(${ids[rejected]},${r.game_id},null)`),{code:'P7120'})
  stage='revocation and cancellation'
  await review(ok,'revoked')
  await assert.rejects(credit(ok),/IDENTITY_REQUIRED/)
  await actor(ok,tx=>tx`select public.process_cancel_game(${ids[ok]},${r.game_id})`,'aal1')
  assert.equal(Number((await sql`select balance from wallets where user_id=${ids[ok]}`)[0].balance),150)
  await review(rejected,'invalid')
  await assert.rejects(review(rejected),{code:'P7121'})
  stage='invalid data or missing image'
  await submit(2,'TEST002','2018-01-01')
  await assert.rejects(review(2),{code:'P7122'})
  await submit(2,'TEST002','2099-12-31','1991-01-01')
  await assert.rejects(review(2),{code:'P7122'})
  await submit(2,'TEST002','2099-12-31','1990-01-01',false)
  await assert.rejects(review(2),{code:'P7123'})
  await submit(2,'TEST002')
  await review(2)
  stage='change and stale revision'
  const previous=revision[2]
  await assert.rejects(sql`update public.profile_identity_documents set full_name='Outro Perfil' where user_id=${ids[2]}`,/revision/)
  await submit(2,'TEST003')
  assert.match(await status(2),/análise/)
  await assert.rejects(review(2,'confirmed',5,'aal2',previous),{code:'P7121'})
  await assert.rejects(create(2),{code:'P7120'})
  await review(2)
  await sql`update public.profiles set full_name='Outro Perfil' where id=${ids[2]}`
  await assert.rejects(credit(2),/IDENTITY_REQUIRED/)
  await assert.rejects(create(2),{code:'P7120'})
  const events=await sql`select details from public.audit_logs where action in ('identity_review','identity_submitted')`
  assert(events.length>10)
  assert.doesNotMatch(JSON.stringify(events),/TEST00|TES-001|front.jpg|1990|Teste Local/i)
  assert.equal((await sql`select from public.games where status in ('waiting','playing')`).length,0)
  console.log('PASS admission, migration rollback, independent review, RLS, one of two concurrent approvals, MFA, credits, refund, invalidation and audit')
}
withIsolatedPostgres(exercise,{identity:true}).catch(e=>{console.error('FAIL',stage,e.code,e.message?.slice(0,130));process.exitCode=1})
