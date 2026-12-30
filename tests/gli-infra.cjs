// Opt in only. Requires local:start-mfa and local-supabase.cjs prepare on a new stack.
// Cold backups include local Auth and local Storage. No accounts, paths or keys in stdout.
const { spawnSync } = require('node:child_process')
const { randomBytes, createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createServer } = require('node:net')
const { once } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')
const postgres = require('postgres')
const { options, connect, localRead } = require('./local-supabase.cjs')

const source = 'http://127.0.0.1:56741', destination = 'http://127.0.0.1:56841'
const bucket = 'gli-restore-local'
const mfa = process.argv[2]==='--mfa' ? require('./gli-infra-mfa.cjs') : null
let step = 'preflight'
function check(ok) { if (!ok) throw Error('local check') }
async function data(request) {
  const { data,error } = await request
  check(!error)
  return data
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const elapsed = start => Math.round(performance.now()-start)
function shell(action) {
  const home = process.env.SUECA_LOCAL_DIR
  check(/^\/tmp\/sueca-gli\.[A-Za-z0-9]{8}$/.test(home))
  const args = ['bash','-s','--',action,home]
  if (process.platform==='win32') args.unshift('wsl.exe','-d','Ubuntu-24.04','--exec')
  const child = spawnSync(args[0],args.slice(1),{encoding:'utf8', windowsHide:true, timeout:250000,
    input:readFileSync(path.join(__dirname,'gli-infra.sh'),'utf8').replaceAll('\r\n','\n')})
  if (child.status !== 0) {
    const line = child.stderr?.match(/line (\d+)/)
    if (line) step += ' line '+line[1]
    throw Error('local infrastructure')
  }
  return child.stdout.trim()
}
async function unused(port) {
  const server = createServer()
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  server.close()
  await once(server,'close')
}
function client(url,key) {
  check([source,destination].includes(url))
  return createClient(url,key,{ ...options, global:{ fetch:(input,init)=>{
    check(new URL(input.url??input).origin===url)
    return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(15000)})
  } } })
}
function restored() {
  shell('verify')
  const config = JSON.parse(localRead('restored/status.json'))
  const endpoint = new URL(config.DB_URL)
  check(config.API_URL===destination && config.ANON_KEY && endpoint.hostname==='127.0.0.1'
    && endpoint.port==='56842' && endpoint.pathname==='/postgres' && !endpoint.search)
  const sql = postgres({host:'127.0.0.1',port:56842,database:'postgres',username:'postgres',
    password:decodeURIComponent(endpoint.password),max:2,onnotice(){},connect_timeout:6})
  return {sql,url:destination,anonKey:config.ANON_KEY}
}
async function login(ctx,person) {
  const sessionClient = client(ctx.url,ctx.anonKey)
  const { user,session } = await data(sessionClient.auth.signInWithPassword({
    email:person.email,password:person.password,
  }))
  check(user.id===person.id && session && (await data(sessionClient.auth.getUser())).user.id===person.id)
  return sessionClient
}
async function fileAccess(clients,object,original) {
  const [owner,peer,other] = clients
  const download = c=>c.storage.from(bucket).download(object)
  const bytes = Buffer.from(await (await data(download(owner))).arrayBuffer())
  check(bytes.equals(original) && hash(bytes)===hash(original))
  for (const c of [peer,other]) {
    const r = await download(c)
    const status = r.error?.status ?? r.error?.statusCode ?? r.error?.originalError?.status
    check(!r.data && r.error && [400,403,404].includes(Number(status)))
  }
}
async function originFixture(ctx) {
  const {sql,url,serviceKey} = ctx
  check(url===source)
  const [fresh] = await sql`select not exists(select from auth.users) and not exists(select from public.games)
    and not exists(select from storage.objects) and exists(select from private.app_config where mode='beta') ready`
  check(fresh.ready)
  step='local-auth'
  const admin = client(url,serviceKey)
  const people = []
  for (let i=0; i<3; i++) {
    const email = 'gli-restore-'+i+'@example.invalid', password=randomBytes(30).toString('hex')
    const {user} = await data(admin.auth.admin.createUser({email,password,email_confirm:true,
      user_metadata:{birth_date:'1990-01-01',full_name:'Demo '+i}}))
    people.push({email,password,id:user.id})
  }
  const clients = await Promise.all(people.map(person=>login(ctx,person)))
  for (const c of clients) await data(c.rpc('confirm_demo_eligibility',{p_country:'MZ',p_accept_terms:true}))
  step='source-totp'
  const verifyFactor=mfa && await mfa.prepare(ctx,clients[2],people[2])
  step='private-bucket'
  await data(admin.storage.createBucket(bucket,{public:false,allowedMimeTypes:['application/octet-stream'],fileSizeLimit:131072}))
  // Fixture only, confined to this bucket. Do not change any policy of the application.
  await sql`create policy gli_restore_private_insert on storage.objects for insert to authenticated
    with check (bucket_id='gli-restore-local' and (storage.foldername(name))[1]=(select auth.uid())::text)`
  await sql`create policy gli_restore_private_read on storage.objects for select to authenticated
    using (bucket_id='gli-restore-local' and owner_id=(select auth.uid())::text)`
  const object = people[0].id+'/synthetic.bin', bytes = randomBytes(65536)
  step='upload-and-owner-read'
  await data(clients[0].storage.from(bucket).upload(object,bytes,{contentType:'application/octet-stream',upsert:false}))
  await fileAccess(clients,object,bytes)
  step='waiting-game-and-private-message'
  const game = await data(clients[0].rpc('process_create_game',{p_user_id:people[0].id,p_stake:10}))
  check(game.success && game.game_id)
  const message = await data(clients[0].from('chat_messages').insert({
    sender_id:people[0].id,receiver_id:people[1].id,content:'Antes da cópia local',
  }).select('id').single())
  const [original] = await sql`select system_identifier::text as cluster_id,
    (select count(*)::int from public.transactions) transactions,
    (select sum(balance)::int from public.wallets) balance from pg_control_system()`
  check(original.balance===290 && original.transactions===4)
  for (const c of clients) check(!(await c.auth.signOut()).error)
  if(mfa) { step='source-sessions'; await mfa.signedOut(sql) }
  return {people,object,bytes,game:game.game_id,message:message.id,original,verifyFactor}
}
async function verifyDatabase(sql,state) {
  const [copy] = await sql`select system_identifier::text as cluster_id,
    (select count(*)::int from public.transactions) transactions,
    (select sum(balance)::int from public.wallets) balance,
    (select count(*)::int from auth.users) users,
    (select count(*)::int from storage.objects where bucket_id=${bucket}) objects,
    (select count(*)::int from public.games where id=${state.game} and status='waiting') waiting
    from pg_control_system()`
  check(copy.cluster_id===state.original.cluster_id && copy.balance===state.original.balance
    && copy.transactions===state.original.transactions && copy.users===3 && copy.objects===1 && copy.waiting===1)
  const checks=await sql.unsafe(readFileSync(path.join(__dirname,'../docs/gli/preflight.sql'),'utf8'))
  check(checks.length===27 && !checks.some(r=>/ausente|rever permissões|verificar tabela/i.test(r.state)))
}
async function realtime(ctx,clients,state) {
  const [a,b,c] = clients
  const [sender,recipient] = state.people
  for (const [i,session] of clients.entries()) {
    const read=await data(session.from('chat_messages').select('id').eq('id',state.message))
    check(read.length===(i===2?0:1))
    const balance=await data(session.from('wallets').select('balance').eq('user_id',sender.id))
    check(i===0 ? balance.length===1 && balance[0].balance===90 : !balance.length)
    const eligibility=await data(session.rpc('get_participation_controls'))
    check(eligibility.declared_country==='MZ' && eligibility.excluded_until===null)
  }
  const balances=[[],[],[]], messages=[[],[],[]], heartbeat=[0,0,0]
  step='realtime-subscribe'
  const channels = await Promise.all(clients.map(async (session,i)=>{
    const login = await data(session.auth.getSession())
    await session.realtime.setAuth(login.session.access_token)
    const ch = session.channel('local-restored-'+i)
    ch.on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages',
      filter:'receiver_id=eq.'+recipient.id},evt=>messages[i].push(evt.new.id))
    ch.on('postgres_changes',{event:'UPDATE',schema:'public',table:'wallets',
      filter:'user_id=eq.'+sender.id},evt=>balances[i].push(Number(evt.new.balance)))
    ch.on('postgres_changes',{event:'UPDATE',schema:'public',table:'profiles',
      filter:'id=eq.'+state.people[i].id},evt=>{
      if (evt.new.id===state.people[i].id && evt.new.last_seen_at) heartbeat[i]++
    })
    await new Promise((resolve,reject)=>ch.subscribe(status=>{
      if (status==='SUBSCRIBED') resolve()
      if (['TIMED_OUT','CLOSED','CHANNEL_ERROR'].includes(status)) reject(Error('subscription failed'))
    },14000))
    return ch
  }))
  // After a cold boot SUBSCRIBED may precede the creation of the temporary
  // replication slot. Use a harmless presence pulse as an end-to-end check.
  // Never resend the message, cancellation or any other accounting action.
  step='replication-ready'
  const start=performance.now()
  let slotReady=false
  for (let i=0;i<100;i++) {
    const [result]=await ctx.sql`select
      exists(select from pg_replication_slots where plugin='wal2json' and active
        and confirmed_flush_lsn is not null)
      and (select count(*) from realtime.subscription)>=9 as ready`
    if(result.ready) {slotReady=true;break}
    await wait(100)
  }
  check(slotReady)
  const slotMs=elapsed(start)
  step='presence-ready'
  let pulses=0
  while (pulses<8 && heartbeat.some(n=>n===0)) {
    pulses++
    await Promise.all(clients.map(c=>data(c.rpc('touch_last_seen',{}))))
    for (let i=0;i<20 && heartbeat.some(n=>n===0);i++) await wait(100)
  }
  check(heartbeat.every(n=>n>0))
  const readiness={slotMs,pulses,observed:heartbeat.slice(),confirmedMs:elapsed(start)}
  step='restored-rpc-and-delivery'
  const cancelled=await data(a.rpc('process_cancel_game',{p_user_id:sender.id,p_game_id:state.game}))
  check(cancelled.success)
  const inserted=await data(a.from('chat_messages').insert({
    sender_id:sender.id, receiver_id:recipient.id,content:'Após o restauro local',
  }).select('id').single())
  step='recipient-and-peer-reads'
  check((await data(b.from('chat_messages').select('id').eq('id',inserted.id))).length===1)
  check((await data(c.from('chat_messages').select('id').eq('id',inserted.id))).length===0)
  for (let n=0;n<200 && (!balances[0].length || !messages[0].length || !messages[1].length);n++) await wait(50)
  await wait(1300)
  step='joined-after-write'
  check(channels.every(ch=>ch.state==='joined'))
  step='private-chat-events-'+messages.map(m=>m.length).join('-')
  check(messages[0].length===1 && messages[1].length===1 && messages[0][0]===inserted.id
    && messages[1][0]===inserted.id && !messages[2].length)
  step='wallet-events-'+balances.map(b=>b.length).join('-')
  check(balances[0].join(',')==='100' && !balances[1].length && !balances[2].length)
  step='reconciliation'
  const [ledger] = await ctx.sql`select
    (select count(*)::int from public.wallets w where w.balance<>(select sum(amount)
      from public.transactions t where t.wallet_id=w.id)) mismatches,
    (select sum(balance)::int from public.wallets) balance,
    (select count(*)::int from public.games where status in ('waiting','playing')) open,
    (select count(*)::int from public.transactions) transactions`
  check(!ledger.mismatches && ledger.balance===300 && ledger.transactions===5 && !ledger.open)
  return {ledger,readiness,chatDeliveries:messages.map(m=>m.length),walletDeliveries:balances.map(b=>b.length)}
}
async function main() {
  if (process.argv.length===3 && process.argv[2]==='clean') {
    step='clean-restored-stack'
    shell('clean')
    return {cleaned:true,target:'restored-local-stack'}
  }
  check(process.argv.length===2 || (mfa && process.argv.length===3))
  for (const port of [56841,56842]) await unused(port)
  const ctx=connect()
  let state
  try { state=await originFixture(ctx) } finally { await ctx.sql.end({timeout:5}) }
  step='offline-copy'
  const startedAt=new Date().toISOString(), start=performance.now()
  const [database,storage,manifest] = shell('copy').split(/\s+/)
  check(Number(database)>0 && Number(storage)>state.bytes.length && /^[a-f0-9]{64}$/.test(manifest))
  const copyAndRestoreMs=elapsed(start)
  step='destination-boot'
  shell('boot')
  for (const port of [56741,56742]) await unused(port)
  const restore=restored()
  const bootedMs=elapsed(start)
  let clients=[]
  try {
    step='restored-database'
    await verifyDatabase(restore.sql,state)
    if(mfa) { step='restored-sessions'; await mfa.signedOut(restore.sql) }
    step='fresh-password-logins'
    clients=await Promise.all(state.people.map(person=>login(restore,person)))
    const loginMs=elapsed(start)
    step='private-object-download'
    await fileAccess(clients,state.object,state.bytes)
    const storageMs=elapsed(start)
    step='restored-private-reads'
    const result=await realtime(restore,clients,state)
    if (mfa) {
      // Check ordinary access and event privacy before elevating this client.
      step='restored-totp'
      result.mfa=await state.verifyFactor(restore,clients[2])
    }
    const verifiedMs=elapsed(start)
    for (const c of clients) check(!(await c.auth.signOut()).error)
    if(mfa) {
      step='closed-mfa-sessions'
      await mfa.signedOut(restore.sql)
      result.mfa.sessionsBeforeCopy=0
      result.mfa.sessionsBeforeLogin=0
      result.mfa.sessionsAfterLogout=0
    }
    shell('verify')
    return {passed:true,target:'local-supabase',method:'cold physical volumes',startedAt,
      measuredAt:new Date().toISOString(),sourceStopped:true,distinctVolumes:true,
      ports:{source:[56741,56742],restored:[56841,56842]},
      archive:{postgresBytes:Number(database),storageBytes:Number(storage),manifestSha256:manifest,
        comparedBeforeBoot:true,truncatedStreamRejected:true},
      elapsedMs:{copyAndRestoreMs,bootedMs,loginMs,storageMs,verifiedMs},
      preflight:27,syntheticAccounts:3,freshLogins:3,previousSessionsSignedOut:true,
      object:{bytes:state.bytes.length,sha256:hash(state.bytes),identical:true,deniedReaders:2},
      restoredActiveEntry:10,refundedAfterRecovery:true, ...result}
  } finally {
    for (const c of clients) c.realtime.disconnect()
    await restore.sql.end({timeout:5})
  }
}
main().then(result=>console.log(JSON.stringify(result,null,2))).catch(()=>{
  console.error(JSON.stringify({passed:false,step}))
  process.exitCode=1
})
