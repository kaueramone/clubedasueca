// Isolated native PostgreSQL, actual support actions, no HTTP or real accounts.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { setTimeout:sleep } = require('node:timers/promises')
const fs = require('node:fs')
const path = require('node:path')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')
const { authenticate, sessionActions } = require('./gli-support-actions.cjs')
const hash=value=>createHash('sha256').update(value).digest('hex')
const file=path.join(__dirname,'..','docs/gli/evidencias/continuidade/apoio.json')
const denied=promise=>assert.rejects(promise,error=>error.code==='42501')

// Deal and finish through the existing authenticated RPCs. Five matches by
// the same four synthetic seats should trigger a review signal, not a sanction.
async function play(players) {
  const host=players[0]
  const [{created}]=await host.asUser(tx=>tx`select public.process_create_game(${host.session.id},10) created`)
  assert(created.success)
  const game=created.game_id
  for(const player of players.slice(1)) {
    const [{r}]=await player.asUser(tx=>tx`select public.process_join_game(${player.session.id},${game},null) r`)
    assert(r.success)
  }
  let position=1
  for(let n=0;n<40;n++) {
    const player=players[position]
    const [{s}]=await player.asUser(tx=>tx`select public.get_table_state(${game}) s`)
    const own=s.players.find(seat=>seat.user_id===player.session.id)
    assert.equal(own.position,s.game.current_turn)
    const lead=s.game.current_trick_cards[0]?.card.split('-')[0]
    const card=own.hand.find(c=>c.split('-')[0]===lead)??own.hand[0]
    const [{result}]=await player.asUser(tx=>tx`select public.process_play_card(
      ${game},${card},${player.session.id},${s.game.turn_started_at}::text::timestamptz) result`)
    assert(result.success,result.error)
    position=result.winner_position??(position+1)%4
  }
  const [{s}]=await host.asUser(tx=>tx`select public.get_table_state(${game}) s`)
  assert.equal(s.game.status,'finished')
  assert.equal(s.game.score_a+s.game.score_b,120)
  return game
}

async function run(sql) {
  const started=performance.now()
  const labels=new Map()
  const make=(user,claims,invalid=false)=>sessionActions(sql,{id:user,claims,invalid})
  async function account(label,aal='aal2') {
    const id=randomUUID()
    labels.set(id,label)
    await sql`insert into auth.users values(${id},${label+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${label}::text),now())`
    const actor=make(id,{aal,session_id:randomUUID()})
    await actor.asUser(tx=>tx`select public.confirm_demo_eligibility('MZ',true)`)
    return actor
  }
  const players=[]
  for(let i=1;i<=4;i++) players.push(await account('player-'+i,'aal1'))
  const [reporter,other]=players
  const lead=await account('supervisor')
  const reviewer=await account('reviewer')
  const successor=await account('successor')
  const outsider=await account('other-user')
  const old=reviewer.session.id
  // Only the initial administrator is seeded directly in the disposable DB.
  await sql`update public.profiles set role='admin' where id=${lead.session.id}`
  const elevated=await lead.admin.promoteToAdmin(old)
  assert(elevated.success)
  assert((await lead.admin.promoteToAdmin(successor.session.id)).success)
  assert((await lead.admin.promoteToAdmin(old)).error,'stale promotion refused')
  const games=[]
  for(let i=0;i<5;i++)games.push(await play(players))
  const game=games.at(-1)
  async function gameplay() {
    const rows={}
    for(const name of ['games','game_players','game_moves','wallets','transactions','game_receipts','house_revenue']) {
      rows[name]=await sql`select to_jsonb(t) data from ${sql(name)} t order by 1`
    }
    assert.equal(rows.game_moves.length,200)
    assert.equal(rows.game_receipts.length,20)
    return hash(JSON.stringify(rows))
  }
  const baseline=await gameplay()
  const subject='Integridade do jogo · Mesa '+game
  const complaint='Suspeita de conluio entre os lugares 1 e 3 na terceira vaza. Parecem jogar sempre juntos.'
  const opened=await reporter.support.startConversation(subject,complaint,game)
  assert(opened.success)
  const ticket=opened.conversationId
  assert((await outsider.support.startConversation(subject,complaint,game)).error)
  assert((await outsider.support.startConversation(subject,complaint,randomUUID())).error)
  await denied(outsider.asUser(tx=>tx`select public.create_game_support_ticket(${game},${subject},${complaint})`))
  const generic=await outsider.support.startConversation(subject,'Pedido geral de teste.')
  assert(generic.success)
  const [{game_id}]=await outsider.asUser(tx=>tx`select game_id from live_conversations where id=${generic.conversationId}`)
  assert.equal(game_id,null,'a matching free-text subject proves nothing')
  const mine=async()=> (await reporter.support.getUserConversations()).conversations.find(t=>t.id===ticket)
  const history=async()=> (await reporter.support.getChatMessages(ticket)).messages
  const linked=await mine()
  assert.equal(linked.game_id,game)
  assert.equal(linked.status,'waiting_agent')
  const initial=await history()
  assert.equal(initial.length,1)
  assert.equal(initial[0].message,complaint)
  assert.equal(initial[0].sender_id,reporter.session.id)
  const directStatus=(actor,status='active')=>actor.asUser(tx=>tx`select public.set_support_ticket_status(${ticket},${status})`)
  const directReply=actor=>actor.asUser(tx=>tx`select public.append_support_message(${ticket},'not permitted')`)
  const hidden=async actor=>{
    const [{tickets,messages}]=await actor.asUser(tx=>tx`select
      (select count(*)::int from live_conversations where id=${ticket}) tickets,
      (select count(*)::int from live_messages where conversation_id=${ticket}) messages`)
    assert.deepEqual([tickets,messages],[0,0])
    await denied(directReply(actor))
    await denied(directStatus(actor))
    await assert.rejects(actor.support.adminGetConversations(),/Sem permissão|autenticador/)
    await assert.rejects(actor.admin.getFairPlaySignals(),/Sem permissão|autenticador/)
  }
  await hidden(other)
  await hidden(outsider)
  await denied(directStatus(reporter,'resolved'))
  await denied(reporter.asUser(tx=>tx`update live_conversations set game_id=null where id=${ticket}`))
  await denied(sql.begin(async tx=>{
    await tx`set local role anon`
    await tx`select public.create_game_support_ticket(${game},${subject},${complaint})`
  }))
  for(const claims of [{},{aal:'aal1'},{user_metadata:{aal:'aal2'}}]) await hidden(make(old,claims))
  await assert.rejects(make(old,{aal:'aal2'},true).support.adminAssignConversation(ticket),/autenticador/)
  await assert.rejects(make(lead.session.id,{aal:'aal1'}).admin.toggleBanUser(old,false),/autenticador/)
  const queue=async actor=>(await actor.support.adminGetConversations()).conversations.find(t=>t.id===ticket)
  assert.equal((await queue(reviewer)).game_id,game)
  const assigned=await reviewer.support.adminAssignConversation(ticket)
  assert.equal(assigned.conversation.agent_id,old)
  await denied(directStatus(successor))
  await denied(directReply(successor))
  await denied(reviewer.asUser(tx=>tx`delete from live_messages where conversation_id=${ticket}`))
  await denied(reporter.asUser(tx=>tx`update live_messages set message='changed' where conversation_id=${ticket}`))
  await denied(reviewer.asUser(tx=>tx`select public.admin_fair_play_signals()`))
  const review=await reviewer.admin.getFairPlaySignals()
  assert.deepEqual([review.reviewed,review.partners,review.opponents,review.rematch],[5,2,4,1])
  assert(review.signals.some(signal=>signal.kind==='partners' && signal.games===5 &&
    signal.samples.some(s=>s.game_id===game && s.seats.join(',')==='1,3')))
  for(const id of labels.keys()) assert(!JSON.stringify(review).includes(id))
  const decision='Revimos as cinco partidas deste grupo. A repetição da dupla, por si só, não demonstra conluio. Mantemos o resultado. Pode pedir nova revisão.'
  await assert.rejects(directStatus(reviewer,'resolved'),e=>e.code==='P7102')
  assert((await reviewer.support.sendChatMessage(ticket,decision)).success)
  assert((await reviewer.support.adminResolveConversation(ticket)).success)
  const first=(await history())
  assert(first.some(m=>m.message===decision && m.sender_id===old && !m.is_bot))
  assert((await reviewer.support.adminResolveConversation(ticket)).success)
  assert.equal((await history()).length,first.length)
  assert.equal((await mine()).status,'resolved')

  assert((await lead.admin.toggleBanUser(old,false)).success)
  assert((await lead.admin.toggleBanUser(old,false)).error)
  await hidden(reviewer)
  assert((await reporter.support.sendChatMessage(ticket,'Peço nova revisão por outro responsável.')).success)
  assert.equal((await mine()).status,'waiting_agent')
  assert.equal((await queue(successor)).agent.is_banned,true)
  await denied(directReply(successor))
  await denied(directStatus(successor,'resolved'))

  // Force a failed audit and verify that neither the ticket nor the message
  // log changes. DDL is rolled back with the failing transaction.
  const before=await history()
  await assert.rejects(sql.begin(async tx=>{
    await tx.unsafe(`
      CREATE FUNCTION private.fixture_audit_down() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'fixture failure' USING ERRCODE='P7001'; END $$;
      CREATE TRIGGER fixture_audit_down BEFORE INSERT ON public.audit_logs FOR EACH ROW
        WHEN (NEW.action='support_reassigned') EXECUTE FUNCTION private.fixture_audit_down();
    `).simple()
    await authenticate(tx,successor.session)
    await tx`select public.set_support_ticket_status(${ticket},'active')`
  }), e=>e.code==='P7001')
  assert.equal((await mine()).agent_id,old)
  assert.equal((await history()).length,before.length)

  // Hold a successful transfer uncommitted. A real second connection waits
  // for it, then observes the newly active assignee and cannot take over.
  let competing
  await sql.begin(async tx=>{
    await authenticate(tx,successor.session)
    const [{r,pid}]=await tx`select public.set_support_ticket_status(${ticket},'active') r,pg_backend_pid() pid`
    assert.equal(r.agent_id,successor.session.id)
    competing=directStatus(lead).then(()=>null,e=>e.code)
    const end=performance.now()+4000
    while(true) {
      const [{waiting}]=await tx`select exists(select from pg_locks
        where not granted and ${pid}::int=any(pg_blocking_pids(pid))) waiting`
      if(waiting)break
      assert(performance.now()<end,'no actual row-lock wait')
      await sleep(20)
    }
  })
  assert.equal(await competing,'42501')
  assert((await successor.support.adminAssignConversation(ticket)).success)
  const finalReply='Na revisão não encontrámos outro indício além da repetição do grupo. A decisão mantém-se.'
  await assert.rejects(directStatus(successor,'resolved'),e=>e.code==='P7102')
  assert((await successor.support.sendChatMessage(ticket,finalReply)).success)
  assert((await successor.support.adminResolveConversation(ticket)).success)
  const final=await mine()
  assert(final.status==='resolved' && final.resolved_at && final.agent_id===successor.session.id)
  const messages=await history()
  assert.deepEqual(messages.slice(0,first.length).map(m=>m.id),first.map(m=>m.id))
  assert(messages.some(m=>m.message===finalReply && m.sender_id===successor.session.id && !m.is_bot))
  await hidden(reviewer)
  await hidden(other)

  // Also cover role removal with an active (not banned) account and a
  // conversation whose status already says active. No admin UI demotion exists.
  assert((await lead.admin.toggleBanUser(old,true)).success)
  assert((await reviewer.support.adminAssignConversation(generic.conversationId)).success)
  const changed=await lead.asUser(tx=>tx`update profiles set role='user' where id=${old} returning id`)
  assert.equal(changed.length,1)
  await hidden(reviewer)
  const replacement=await lead.support.adminAssignConversation(generic.conversationId)
  assert.equal(replacement.conversation.agent_id,lead.session.id)
  await denied(reviewer.asUser(tx=>tx`select public.append_support_message(${generic.conversationId},'not permitted')`))
  assert.equal(await gameplay(),baseline)
  const changes=await lead.asUser(tx=>tx`select action,user_id,entity_id,details,created_at from audit_logs
    where entity_id in (${ticket},${generic.conversationId},${old}) order by created_at,id`)
  const access=changes.filter(c=>c.entity_id===old && c.action!=='demo_eligibility_declared')
  assert.deepEqual(access.map(c=>c.action),['promote_admin','ban_user','unban_user','change_role'])
  assert(access.every(c=>c.user_id===lead.session.id && c.details.source==='authenticated'))
  assert.deepEqual(access.map(({details:d})=>[d.previous_role,d.new_role,d.previous_status,d.new_status]),[
    ['user','admin',false,false],['admin','admin',false,true],
    ['admin','admin',true,false],['admin','user',false,false],
  ])
  const transfers=changes.filter(c=>c.action==='support_reassigned')
  assert.equal(transfers.length,2)
  assert.deepEqual(transfers.map(c=>c.details.reason),['blocked','role_revoked'])
  assert(transfers.every(c=>c.details.previous_agent===old && c.details.new_agent===c.user_id && c.details.aal==='aal2'))
  const track=changes.filter(c=>c.entity_id===ticket)
  assert(track.every(c=>c.details.game_id===game))
  assert.equal(track.filter(c=>c.action==='support_game_linked').length,1)
  assert.equal(track.filter(c=>c.details.new_status==='resolved').length,2)
  for(const text of [complaint,decision,finalReply]) assert(!JSON.stringify(changes).includes(text))
  const [{postgres}]=await sql`select version() postgres`
  const inputs=['supabase/migrations/20261229221500_support_reassignment.sql',
    'src/features/chat/actions.ts','src/app/admin/actions.ts','src/lib/admin-mfa.ts']
  return {
    measuredAt:new Date().toISOString(),target:'isolated-local-postgresql',postgres,
    elapsedMs:Math.round(performance.now()-started),auth:'synthetic claims, real SQL roles and RLS',
    testSha256:hash(fs.readFileSync(__filename)),adapterSha256:hash(fs.readFileSync(require.resolve('./gli-support-actions.cjs'))),
    inputSha256:Object.fromEntries(inputs.map(name=>[name,hash(fs.readFileSync(path.join(__dirname,'..',name)))])),
    game,ticket,completed:games.length,plays:200,receipts:20,gameAndLedgerUnchanged:true,
    complaint,structuredLink:true,otherPlayerHidden:true,outsiderBlocked:true,legacySubjectUnverified:true,
    permissions:{missingAalDenied:true,aal1Denied:true,metadataDenied:true,invalidClaimsDenied:true,
      aal2AdminAllowed:true,revokedSessionDenied:true,ordinaryAal2Denied:true},
    syntheticSessions:[lead,reviewer,successor,reporter].map(({session})=>({
      actor:labels.get(session.id),aal:session.claims.aal,id:session.claims.session_id,
    })),
    access:access.map(({action,user_id,entity_id,details,created_at})=>({
      action,at:created_at,actor:labels.get(user_id),target:labels.get(entity_id),...details})),
    triage:{partners:review.partners,opponents:review.opponents,rematch:review.rematch,reviewed:review.reviewed},
    decision,finalReply,resolvedAt:final.resolved_at,historyRows:messages.length,
    historyPreserved:true,replyVisible:true,activeAssigneeProtected:true,failedAuditRolledBack:true,
    resolutionsWithoutReplyRefused:2,
    competingClaimBlocked:true,transfers:transfers.map(c=>({
      at:c.created_at,from:labels.get(c.details.previous_agent),to:labels.get(c.user_id),
      reason:c.details.reason,aal:c.details.aal,linkedCase:c.entity_id===ticket,
    })),
    caseEvents:track.map(c=>({at:c.created_at,action:c.action,actor:labels.get(c.user_id),
      previous:c.details.previous_status,current:c.details.new_status})),
  }
}

async function main() {
  assert(process.argv.length===2 || (process.argv.length===3 && process.argv[2]==='--write'))
  const report=await withIsolatedPostgres(run,{max:4})
  const json=JSON.stringify(report,null,2)+'\n'
  if(process.argv[2]==='--write') {
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,json,{flag:'wx'})
  }
  process.stdout.write(json)
}
main().catch(error=>{console.error('FAIL',error.code,error.message,error.stack);process.exitCode=1})
