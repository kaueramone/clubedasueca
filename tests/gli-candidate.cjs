// Install only in the disposable loopback CLI stack. The load fixtures exercise
// Storage, JWT AAL2, PostgREST, review and RLS. They do not prove a real identity.
'use strict'
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { createClient } = require('@supabase/supabase-js')
const sharp = require('sharp')
const { connect, localRead, options, fixtureName } = require('./local-supabase.cjs')
const { installCandidateMigrations, candidateNames } = require('./database-schema.cjs')
let stage = 'preconditions'

async function verify(sql, load) {
  const users=await sql`select u.id,u.email,p.full_name,p.role,p.is_banned,
      exists(select from auth.mfa_factors where user_id=u.id and status='verified' and factor_type='totp') mfa
    from auth.users u left join public.profiles p on p.id=u.id order by u.email`
  assert(users.length===(load?140:0))
  assert((await sql`select from public.games limit 1`).length===0)
  if(!load)return []
  const {accounts}=JSON.parse(localRead('sessions.json'))
  assert(accounts.length===140)
  return users.map((u,i)=>{
    const a=accounts[i]
    assert(u.email==='local-'+String(i+1).padStart(3,'0')+'@example.invalid' && a.id===u.id &&
      u.full_name===fixtureName(i) && !u.is_banned && u.role==='user' && u.mfa)
    return {...a,name:u.full_name}
  })
}
async function install(sql){
  stage='migrations'
  const hash=createHash('sha256')
  await sql.begin(async tx=>{
    await installCandidateMigrations(async source=>{
      hash.update(source.replaceAll('\r\n','\n'))
      await tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()
    })
    await tx`notify pgrst,'reload schema'`
  })
  console.log('PASS candidate migrations',candidateNames.length,hash.digest('hex'))
}
async function seed({sql,serviceKey,anonKey,url},accounts){
  const storage=createClient(url,serviceKey,options).storage.from('identity-documents')
  const client=a=>createClient(url,anonKey,{...options,global:{headers:{Authorization:'Bearer '+a.access_token}}})
  const photo=await sharp({create:{width:720,height:480,channels:3,background:'#174132'}})
    .composite([{input:Buffer.from('<svg width="720" height="480"><text x="75" y="215" fill="white" font-size="35">TESTE LOCAL</text><text x="75" y="275" fill="white" font-size="28">SEM VALOR DOCUMENTAL</text></svg>')}])
    .jpeg().toBuffer()
  stage='fixture images'
  const revisions=[]
  for(let i=0;i<accounts.length;i++){
    const a=accounts[i]
    const prev=await sql`select revision from public.profile_identity_documents where user_id=${a.id}`
    if(prev.length){revisions.push(prev[0].revision);continue}
    const revision=randomUUID(), path=a.id+'/'+revision+'/front.jpg'
    const {error}=await storage.upload(path,photo,{contentType:'image/jpeg',cacheControl:'0',upsert:false})
    if(error)throw Error('Local private upload failed')
    await sql`insert into public.profile_identity_documents(user_id,revision,full_name,document_number,birth_date,
       expiry_date,country,document_type,source,front_path,consent_version)
       values(${a.id},${revision},${a.name},${'LOCAL'+String(i+1).padStart(4,'0')},'1990-01-01',
       '2099-12-31','MOZ','passport','manual_submission',${path},'manual-review-v1')`
    revisions.push(revision)
  }
  stage='synthetic reviews'
  const review=async(reviewer,start,end)=>{
    const id=accounts[reviewer].id
    const api=client(accounts[reviewer])
    const promote=await sql`update public.profiles set role='admin' where id=${id} and role='user' returning id`
    assert(promote.length===1)
    try{
      for(let i=start;i<end;i++){
        assert(i!==reviewer)
        const user=accounts[i].id
        if((await sql`select from public.profile_identity_documents where user_id=${user} and review_status='approved'`).length)continue
        const {error}=await api.rpc('review_identity_document',{p_user_id:user,p_revision:revisions[i],p_reason:'confirmed'})
        if(error)throw Object.assign(Error('Review failed'),{code:error.code})
      }
    }finally{
      await sql`update public.profiles set role='user' where id=${id} and role='admin'`
    }
  }
  await review(139,0,139)
  await review(0,139,140)
  stage='verification'
  await verify(sql,true)
  const [{approved,decisions}]=await sql`select (select count(*)::int from public.profile_identity_documents
      where review_status='approved' and reviewed_by<>user_id) approved,
      (select count(*)::int from public.audit_logs where action='identity_review') decisions`
  assert(approved===140 && decisions===140)
  for(const a of accounts){
    const status=await client(a).rpc('identity_credit_status')
    assert(!status.error && status.data===null)
  }
  const visible=await client(accounts[0]).from('profile_identity_documents').select('user_id')
  assert(!visible.error && visible.data.length===1 && visible.data[0].user_id===accounts[0].id)
  console.log('PASS 140 synthetic local approvals, 140 AAL2 checks, zero remaining administrators, private RLS')
}
async function main(mode){
  assert(['install','load','seed'].includes(mode))
  const ctx=connect()
  try{
    const accounts=await verify(ctx.sql,mode!=='install')
    if(mode!=='seed')await install(ctx.sql)
    if(mode!=='install')await seed(ctx,accounts)
  }finally{await ctx.sql.end({timeout:5})}
}
main(process.argv[2]).catch(e=>{
  console.error('FAIL',stage,e.code||e.name,e.stack?.match(/gli-candidate\.cjs:(\d+)/)?.[1])
  process.exitCode=1
})
