// Fresh, disposable local Supabase CLI project only, immediately after prepare.
// No saved account sessions. Never print provider responses or exception data.
const { createHmac, randomBytes } = require('node:crypto')
const { setTimeout:wait } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')
const { connect, options } = require('./local-supabase.cjs')

let step = 'local-preflight'
function check(ok) { if (!ok) throw new Error('check failed') }
async function data(request) {
  const result = await request
  check(!result.error)
  return result.data
}

// An in-memory authenticator for the TOTP secret just issued by local GoTrue.
// RFC 6238, 30 s, six digits. Only the current time step is ever submitted.
function currentCode(secret) {
  check(typeof secret==='string' && /^[A-Z2-7]+=*$/.test(secret))
  const key = Buffer.alloc(Math.floor(secret.replace(/=+$/,'').length * 5 / 8))
  let bits=0, pending=0, index=0
  for (const ch of secret) {
    if (ch==='=') break
    pending=(pending<<5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch)
    bits+=5
    if (bits>=8) {
      bits-=8
      key[index++]=pending>>bits
      pending&=(1<<bits)-1
    }
  }
  check(key.length>0 && index===key.length)
  const counter=Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)))
  const digest=createHmac('sha1',key).update(counter).digest()
  key.fill(0)
  const binary=digest.readUInt32BE(digest.at(-1)&15) & 0x7fffffff
  digest.fill(0)
  return String(binary%1000000).padStart(6,'0')
}

async function level(client,aal,admin) {
  check((await data(client.auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel===aal)
  check(await data(client.rpc('is_admin',{}))===admin)
}

async function enroll(client) {
  const {mfa}=client.auth
  const factor=await data(mfa.enroll({
    factorType:'totp',friendlyName:'Clube da Sueca Admin',issuer:'Clube da Sueca',
  }))
  check(factor.type==='totp' && factor.id)
  await level(client,'aal1',false)
  const remaining=30000-Date.now()%30000
  if (remaining<4000) await wait(remaining+500)
  await data(mfa.challengeAndVerify({factorId:factor.id,code:currentCode(factor.totp.secret)}))
  const factors=await data(mfa.listFactors())
  check(factors.totp.some(f=>f.id===factor.id && f.status==='verified'))
  await level(client,'aal2',true)
}

async function gameFor(players) {
  const [host]=players
  const created=await data(host.client.rpc('process_create_game',{p_user_id:host.id,p_stake:10}))
  check(created.success && created.game_id)
  const args={p_game_id:created.game_id}
  for (const seat of players.slice(1)) {
    check((await data(seat.client.rpc('process_join_game',{
      ...args,p_user_id:seat.id,p_preferred_team:null,
    }))).success)
  }
  const snapshot=client=>data(client.rpc('get_table_state',args))
  const first=await snapshot(host.client)
  let turn=first.game.current_turn
  for (let i=0;i<40;i++) {
    const seat=players.find(p=>p.id===first.players.find(s=>s.position===turn).user_id)
    const s=await snapshot(seat.client)
    check(s.game.current_turn===turn && s.game.status==='playing')
    const hand=s.players.find(p=>p.user_id===seat.id).hand
    const lead=s.game.current_trick_cards[0]?.card.split('-')[0]
    const card=hand.find(c=>c.split('-')[0]===lead)??hand[0]
    const result=await data(seat.client.rpc('process_play_card',{
      ...args,p_acting_user_id:seat.id,p_card:card,p_expected_turn:s.game.turn_started_at,
    }))
    check(result.success)
    if (i<39) turn=(await snapshot(host.client)).game.current_turn
  }
  const {game}=await snapshot(host.client)
  check(game.status==='finished' && game.score_a+game.score_b===120)
  return created.game_id
}

async function run({sql,url,anonKey,serviceKey}) {
  check(url==='http://127.0.0.1:56741' && [].concat(sql.options.host).every(host=>host==='127.0.0.1'))
  const [baseline]=await sql`select not exists(select from auth.users) and not exists(select from public.profiles)
    and not exists(select from public.games) and not exists(select from public.live_conversations)
    and exists(select from pg_trigger where tgrelid='public.live_conversations'::regclass
      and tgname='require_game_reply' and tgenabled='O') ready`
  check(baseline.ready)
  const settings={...options,global:{fetch:(input,init)=>{
    check(new URL(input.url??input).origin===url)
    return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(15000)})
  }}}
  const creator=createClient(url,serviceKey,settings)
  const accounts=[]
  step='six-local-accounts'
  for (let i=0;i<6;i++) {
    const email='local-mfa-'+i+'@example.invalid'
    const password=randomBytes(30).toString('hex')
    const {user}=await data(creator.auth.admin.createUser({email,password,email_confirm:true,
      user_metadata:{birth_date:'1990-01-01',full_name:'DemoMfa'+i}}))
    const client=createClient(url,anonKey,settings)
    const login=await data(client.auth.signInWithPassword({email,password}))
    check(login.user.id===user.id)
    await data(client.rpc('confirm_demo_eligibility',{p_country:'MZ',p_accept_terms:true}))
    accounts.push({client,id:user.id})
  }
  const [supervisor,reviewer,...players]=accounts
  const lead=supervisor.client, agent=reviewer.client, reporter=players[0].client
  step='local-supervisor-bootstrap'
  // Only the first administrator requires a fixture bootstrap. Subsequent
  // access changes use the supervisor's authenticated PostgREST connection.
  const seeded=await sql`update public.profiles set role='admin' where id=${supervisor.id}
    and role='user' and not is_banned returning id`
  check(seeded.length===1)
  await level(lead,'aal1',false)
  step='supervisor-totp'
  await enroll(lead)
  const role=async (from,to)=>{
    const row=await data(lead.from('profiles').update({role:to}).eq('id',reviewer.id)
      .eq('role',from).eq('is_banned',false).select('id,role').single())
    check(row.id===reviewer.id && row.role===to)
  }
  step='reviewer-promotion'
  await role('user','admin')
  await level(agent,'aal1',false)
  step='four-player-game'
  const game=await gameFor(players)
  step='participant-report'
  const message='Suspeita de conluio entre os lugares 1 e 3 na terceira vaza.'
  const ticket=await data(reporter.rpc('create_game_support_ticket',{
    p_game_id:game,p_subject:'Integridade da partida',p_message:message,
  }))
  check(ticket)
  const id={p_conversation_id:ticket}
  const read=client=>data(client.from('live_conversations').select('game_id,status,agent_id').eq('id',ticket))
  const messages=client=>data(client.from('live_messages').select('sender_id,is_bot,message').eq('conversation_id',ticket))
  const status=(client,p_status)=>client.rpc('set_support_ticket_status',{...id,p_status})
  const reply=(client,p_message)=>client.rpc('append_support_message',{...id,p_message})
  const hidden=async client=>{
    check((await read(client)).length===0 && (await messages(client)).length===0)
    check((await status(client,'active')).error?.code==='42501')
    check((await reply(client,'Não autorizada')).error?.code==='42501')
  }
  step='player-and-aal1-isolation'
  await hidden(players[1].client)
  await hidden(agent)
  step='reviewer-totp'
  await enroll(agent)
  step='aal2-support'
  const [linked]=await read(agent)
  check(linked.game_id===game && linked.status==='waiting_agent')
  check((await messages(agent)).some(m=>m.sender_id===players[0].id && m.message===message))
  check((await data(status(agent,'active'))).agent_id===reviewer.id)
  step='answer-before-resolution'
  const before=await messages(reporter)
  check((await status(agent,'resolved')).error?.code==='P7102')
  check((await read(reporter))[0].status==='active' && (await messages(reporter)).length===before.length)
  const answer='Revimos a vaza indicada. Esta jogada isolada não comprova conluio. Pode pedir nova revisão.'
  await data(reply(agent,answer))
  check((await data(status(agent,'resolved'))).status==='resolved')
  check((await messages(reporter)).some(m=>!m.is_bot && m.sender_id===reviewer.id && m.message===answer))
  check((await read(reporter))[0].status==='resolved')

  step='revoke-role-same-session'
  const currentToken=async()=> (await data(agent.auth.getSession())).session.access_token
  const token=await currentToken()
  check(token)
  await role('admin','user')
  await level(agent,'aal2',false)
  await hidden(agent)
  check(await currentToken()===token)
  check((await read(lead))[0].status==='resolved')
  step='access-audit'
  const audit=await data(lead.from('audit_logs').select('action,user_id,details')
    .eq('entity_id',reviewer.id).in('action',['promote_admin','change_role']).order('created_at'))
  check(audit.length===2 && audit.every(event=>event.user_id===supervisor.id))
  check(audit[0].details.previous_role==='user' && audit[0].details.new_role==='admin')
  check(audit[1].details.previous_role==='admin' && audit[1].details.new_role==='user')
  step='six-account-reconciliation'
  const [ledger]=await sql`select
    (select count(*)::int from public.games where status='finished') finished,
    (select count(*)::int from public.game_receipts) receipts,
    (select count(*)::int from public.game_moves where automatic=false) manual,
    (select count(*)::int from public.wallets w where w.balance<>(select sum(amount)
      from public.transactions t where t.wallet_id=w.id)) mismatches,
    (select sum(balance)::int from public.wallets)+(select coalesce(sum(amount),0)::int from public.house_revenue) total`
  check(ledger.finished===1 && ledger.receipts===4 && ledger.manual===40 && !ledger.mismatches && ledger.total===600)
  return {
    passed:true,measuredAt:new Date().toISOString(),target:'local-supabase',ledger,
    accounts:6,players:4,completedGames:1,manualPlays:40,authentication:'GoTrue TOTP',
    verifiedFactors:2,transport:'PostgREST',adminAtAal1:false,adminAtAal2:true,
    linkedReport:true,otherPlayerHidden:true,aal1Denied:true,aal2ReviewerAllowed:true,
    prematureResolutionDenied:true,replyVisible:true,resolved:true,
    accessChangeAudited:true,adminAfterRoleRemoval:false,sameAal2Token:true,
    revokedReviewerDenied:true,supervisorRetainsRead:true,
  }
}

async function main() {
  check(process.argv.length===2)
  const ctx=connect()
  try {return await run(ctx)}
  finally {await ctx.sql.end({timeout:5})}
}
if (require.main===module) main().then(result=>{
  process.stdout.write(JSON.stringify(result,null,2)+'\n')
}).catch(()=>{
  process.stderr.write(JSON.stringify({passed:false,step})+'\n')
  process.exitCode=1
})
