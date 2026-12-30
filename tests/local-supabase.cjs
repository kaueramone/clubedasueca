// Dedicated disposable Supabase CLI project only. Never read remote app environment variables.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')
const postgres = require('postgres')
const { installGameSchema, installCurrentMigrations } = require('./database-schema.cjs')
const root = path.resolve(__dirname, '..')
const home = process.env.SUECA_LOCAL_DIR
const url = 'http://127.0.0.1:56741'
const options = { auth: {persistSession:false, autoRefreshToken:false, detectSessionInUrl:false} }

function local(args, input) {
  assert(/^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(home), 'SUECA_LOCAL_DIR must point to a dedicated scratch directory')
  const [bin,...rest] = process.platform==='win32' ? ['wsl.exe','-d','Ubuntu-24.04','--exec',...args] : args
  return execFileSync(bin,rest,{encoding:'utf8',input,windowsHide:true,stdio:['pipe','pipe','pipe']}).trim()
}
const localRead = file => local(['cat',home+'/'+file])
const persist = (file,data) => local(['python3','-c',
  "import os,sys; f=os.open(sys.argv[1]+'.part',os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600); os.write(f,sys.stdin.buffer.read()); os.close(f); os.replace(sys.argv[1]+'.part',sys.argv[1])",
  home+'/'+file], JSON.stringify(data))

function connect() {
  const config = localRead('caso/supabase/config.toml')
  assert(config.includes('project_id = "sueca_gli_local29"'))
  const status = JSON.parse(localRead('status.json'))
  assert(status.API_URL===url && status.ANON_KEY && status.SERVICE_ROLE_KEY)
  const db = new URL(status.DB_URL)
  assert(db.hostname==='127.0.0.1' && db.port==='56742' && db.pathname==='/postgres' && !db.search)
  for(const [name,port,host] of [['db',5432,56742],['kong',8000,56741]]) {
    assert(local(['docker','port','supabase_'+name+'_sueca_gli_local29',String(port)])==='127.0.0.1:'+host)
  }
  const sql = postgres({host:'127.0.0.1',port:56742,database:'postgres',username:'postgres',
    password:decodeURIComponent(db.password),max:6,onnotice(){},connect_timeout:6})
  return {sql,url,anonKey:status.ANON_KEY,serviceKey:status.SERVICE_ROLE_KEY}
}

async function prepare({sql}) {
  const [before] = await sql`select to_regclass('public.profiles') is_installed, (select count(*) from auth.users) n`
  assert(!before.is_installed && Number(before.n)===0,'A fresh, empty local instance is required')
  await sql.begin(async tx => {
    // Keep the entire fixture install atomic. Only strip standalone outer
    // transaction statements, leaving PL/pgSQL blocks untouched.
    const exec = source => tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()
    await tx`set local search_path = public, extensions`
    await installGameSchema(exec,{localSupabase:true})
    await installCurrentMigrations(exec,{identity:true})
    await tx`notify pgrst,'reload schema'`
  })
  console.log('PASS isolated Supabase schema and identity variant')
}

async function provision({sql,anonKey,serviceKey},candidate=false) {
  const admin = createClient(url,serviceKey,options)
  const [baseline]=await sql`select count(*) as n from auth.users`
  assert(Number(baseline.n)===0,'Provisioning requires a clean fixture set')
  const start = Date.now()
  const accounts = []
  for(let i=0;i<140;i++) {
    const password=randomBytes(30).toString('hex')
    const email='local-'+String(i+1).padStart(3,'0')+'@example.invalid'
    const {data:created,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,
      user_metadata:{birth_date:'1990-01-01',full_name:candidate
        ? fixtureName(i) : 'Demo'+String(i+1).padStart(3,'0')}})
    if(error) throw error
    // Password grant budget: 20 initial logins, then one per 2.1 s. This
    // leaves headroom under the 150 token grants/5 minutes per IP default.
    if(i>=20) await wait(2100)
    const client=createClient(url,anonKey,options)
    let login=await client.auth.signInWithPassword({email,password})
    for(let retry=0; login.error?.status===429 && retry<3;retry++) {
      await wait(12000)
      login=await client.auth.signInWithPassword({email,password})
    }
    if(login.error) throw login.error
    const {user,access_token,refresh_token}=candidate
      ? await require('./gli-load-mfa.cjs').upgradeLogin(client,login.data.session) : login.data.session
    assert(user.id===created.user.id)
    const eligible=await client.rpc('confirm_demo_eligibility',{p_country:'MZ',p_accept_terms:true})
    if(eligible.error) throw eligible.error
    accounts.push({id:user.id,access_token,refresh_token})
    if(accounts.length%20===0) console.log('Local Auth: '+accounts.length+' / 140')
  }
  const [{n}]=await sql`select count(*) n from wallets where balance=100`
  assert(Number(n)===140,'Unexpected starting balances')
  persist('sessions.json',{accounts,authMs:Date.now()-start})
}

async function main(mode) {
  const ctx=connect()
  try {
    if(mode==='prepare') return await prepare(ctx)
    if(mode==='provision') return await provision(ctx)
    if(mode==='provision-candidate') return await provision(ctx,true)
    const info=JSON.parse(localRead('sessions.json'))
    assert(info.accounts.length===140)
    if(mode==='realtime' || mode==='full') {
      const result=await require('./free-realtime.cjs')({...ctx,accounts:info.accounts,full:mode==='full'})
      console.log(JSON.stringify({authMs:info.authMs,...result},null,2))
    } else if(mode==='controls') {
      const result=await require('./local-controls.cjs')({...ctx,accounts:info.accounts})
      console.log(JSON.stringify(result,null,2))
    } else if(mode==='deadline') {
      const result=await require('./local-deadline.cjs')({...ctx,accounts:info.accounts})
      console.log(JSON.stringify(result,null,2))
    } else if(mode==='recall') {
      const result=await require('./local-recall.cjs')({...ctx,accounts:info.accounts})
      console.log(JSON.stringify(result,null,2))
    } else if(mode==='reconcile') {
      const result=await require('./local-reconciliation.cjs')({...ctx,accounts:info.accounts})
      console.log(JSON.stringify(result,null,2))
    } else throw Error('Expected prepare, provision, realtime, full, controls, deadline, recall or reconcile')
  } finally {await ctx.sql.end({timeout:5})}
}
if(require.main===module) main(process.argv[2]).catch(e=>{
  console.error('FAIL',e.code??'',String(e.message).replace(/eyJ[^\s]+/g,'[redacted]').slice(0,320),e.where?.slice(0,150)??'')
  process.exitCode=1
})
function fixtureName(i) {
  const suffix=String.fromCharCode(65+Math.floor(i/26),65+i%26)
  // Portuguese name normalization removes these connectors when standalone.
  return 'Ensaio '+(['DA','DE','DO'].includes(suffix)?'Local ':'')+suffix
}
module.exports={connect,localRead,options,persist,fixtureName}
