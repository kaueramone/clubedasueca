'use strict'
// A cold backup of the entire disposable native cluster. Neither directory,
// user IDs, cards, private contents nor credentials leave the test process.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash,randomUUID} = require('node:crypto')
const {isDeepStrictEqual} = require('node:util')
const {withIsolatedPostgres} = require('./isolated-postgres.cjs')
const {seed} = require('./gli-period.cjs')
const {report} = require('./gli-period-report.cjs')

const now = ()=>performance.now()
const elapsed = start=>Math.round(now()-start)
let phase = 'arguments'

// Include empty directories and all regular files, including WAL, the
// PostgreSQL catalogue and role definitions. Reject external links.
function manifest(root) {
  const tree = new Map()
  let bytes=0,files=0
  function visit(directory) {
    for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      assert(!entry.isSymbolicLink())
      const file = path.join(directory,entry.name)
      const key = path.relative(root,file)
      if (entry.isDirectory()) {
        tree.set(key,null)
        visit(file)
      } else {
        assert(entry.isFile())
        const content = fs.readFileSync(file)
        tree.set(key,createHash('sha256').update(content).digest('hex'))
        files++
        bytes+=content.length
      }
    }
  }
  visit(root)
  assert(tree.has('PG_VERSION') && tree.has(path.join('global','pg_control')) && tree.has('pg_wal'))
  assert(!tree.has('postmaster.pid'))
  return {tree,bytes,files}
}

function transfer({source,backup,restored}) {
  const start = now()
  const original = manifest(source)
  const copy = (a,b)=>fs.cpSync(a,b,{recursive:true,errorOnExist:true,force:false})
  copy(source,backup)
  assert(isDeepStrictEqual(manifest(backup),original))
  const backupVerifiedMs = elapsed(start)
  const restoreStart = now()
  copy(backup,restored)
  // Damage a file only in the stopped destination. It must fail inspection
  // before startup, then match every original byte after replacement.
  const file = path.join(restored,'PG_VERSION')
  assert(fs.realpathSync(file)===file && fs.statSync(file).nlink===1)
  fs.appendFileSync(file,'\n')
  assert(!isDeepStrictEqual(manifest(restored),original))
  fs.copyFileSync(path.join(backup,'PG_VERSION'),file)
  assert(isDeepStrictEqual(manifest(restored),original))
  return {files:original.files,bytes:original.bytes,verification:'SHA-256 per file',
    damagedDestinationRejected:true,backupVerifiedMs,restoreAndCheckMs:elapsed(restoreStart)}
}

const actor = (sql,user,run)=>sql.begin(async tx=>{
  await tx`set local role authenticated`
  await tx`select set_config('request.jwt.claim.sub',${user},true),
    set_config('request.jwt.claim.role','authenticated',true)`
  return run(tx)
})
const offer = async (sql,user,id=null,decision=null)=>{
  const [{r}]=await actor(sql,user,tx=>tx`select public.random_table(${id},${decision}) as r`)
  return r
}
const create = async (sql,user)=>{
  const [{r}]=await actor(sql,user,tx=>tx`select public.process_create_game(${user},10) as r`)
  assert(r.success)
  return r.game_id
}

async function play(sql,game) {
  const [{id}] = await sql`select p.user_id as id from public.game_players p join public.games g
    on p.game_id=g.id and p.position=g.current_turn where g.id=${game} and g.status='playing'`
  return actor(sql,id,async tx=>{
    const [{s}] = await tx`select public.get_table_state(${game}) as s`
    const hand=s.players.find(player=>player.user_id===id).hand
    const lead=s.game.current_trick_cards[0]?.card.split('-')[0]
    const card=hand.find(c=>c.split('-')[0]===lead)??hand[0]
    const turn=s.game.turn_started_at
    const [{r}]=await tx`select public.process_play_card(${game},${card},${id},${turn}::text::timestamptz) as r`
    if (r.success) return {id,turn,card,automatic:false}
    // Keep the original deadline. A slower machine may have crossed it.
    assert.match(r.error,/Tempo esgotado/)
    const [{result}]=await tx`select public.process_turn_timeout(${game}) as result`
    assert(result.success)
    return {automatic:true}
  })
}

async function setup(sql) {
  phase='settled game and posted credits'
  const {ids,game:settled} = await seed(sql)
  const [host,guest,third,fourth] = ids
  const waitingHost=randomUUID(), outsider=randomUUID()
  for (const [i,id] of [waitingHost,outsider].entries()) {
    await sql`insert into auth.users values(${id},${'recovery-'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Recovery '+i}::text),now())`
    await actor(sql,id,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`)
  }
  phase='offers, audit and interrupted game'
  const game=await create(sql,host)
  const accepted=await offer(sql,guest)
  assert.equal((await offer(sql,guest,accepted.id,true)).state,'accepted')
  const declined=await offer(sql,third)
  assert.equal((await offer(sql,third,declined.id,false)).state,'declined')
  for (const id of [third,fourth]) {
    const [{r}]=await actor(sql,id,tx=>tx`select public.process_join_game(${id},${game},null) as r`)
    assert(r.success)
  }
  const waiting=await create(sql,waitingHost)
  const pending=await offer(sql,outsider)
  assert.equal(pending.state,'offered')
  const message=randomUUID()
  await actor(sql,guest,async tx=>{
    await tx`select public.send_game_message(${game},'Teste da mesa',${message})`
    await tx`insert into public.chat_messages(sender_id,receiver_id,content) values(${guest},${host},'Teste privado')`
  })
  let previous
  for(let i=0;i<6;i++) {
    previous=await play(sql,game)
    assert(!previous.automatic)
  }
  return {ids,guest,third,settled,game,waitingHost,waiting,outsider,previous,
    accepted:accepted.id,declined:declined.id,pending:pending.id,message}
}

// Compare all application tables and policy definitions independently of the
// file comparison. No raw row values are included in the exported evidence.
async function inspect(sql) {
  return sql.begin('isolation level repeatable read read only',async tx=>{
    await tx`set local time zone 'UTC'`
    const [context]=await tx`select system_identifier::text as system,
      current_setting('server_version_num')::int as version from pg_control_system()`
    const relations=await tx`select n.nspname as schema,c.relname as name,c.relkind as kind,
        c.relrowsecurity,c.relforcerowsecurity,c.relacl::text
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private','auth','storage','dashboard_internal')
      and c.relkind in ('r','p','v','S') order by 1,2`
    const tables={}
    for(const relation of relations.filter(r=>r.kind==='r' || r.kind==='p')) {
      const name=relation.schema+'.'+relation.name
      const [rows]=await tx`select count(*)::int as n,
        encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by to_jsonb(t)::text),''),'UTF8')),'hex') as digest
        from ${tx(name)} t`
      tables[name]=rows
    }
    const policies=await tx`select * from pg_policies where schemaname in
      ('public','private','auth','storage','dashboard_internal') order by schemaname,tablename,policyname`
    const routines=await tx`select n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) as signature,
        p.prosecdef,p.proconfig,p.proacl::text,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as digest
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in
        ('public','private','auth','storage','dashboard_internal') order by 1,2,3`
    const roles=await tx`select rolname,rolsuper,rolcanlogin,rolbypassrls from pg_roles
      where rolname in ('anon','authenticated','service_role') order by 1`
    const columns=await tx`select table_schema,table_name,column_name,grantee,privilege_type
      from information_schema.column_privileges where grantee in ('anon','authenticated','service_role')
      order by 1,2,3,4,5`
    const publications=await tx`select pubname,schemaname,tablename,attnames from pg_publication_tables order by 1,2,3`
    return {context,tables,relations:[...relations],policies:[...policies],routines:[...routines],
      roles:[...roles],columns:[...columns],publications:[...publications]}
  })
}

async function views(sql,{ids,game,outsider}) {
  const snapshots=[]
  for(const [i,id] of ids.entries()) {
    await actor(sql,id,async tx=>{
      const [{state}]=await tx`select public.get_table_state(${game}) #- '{game,server_now}' as state`
      assert(state.game.status==='playing' && state.game.current_trick_cards.length===2 &&
        state.game.previous_trick_cards.length===4 && state.players.length===4 && state.game.turn_deadline)
      for (const p of state.players) assert.equal(p.hand.length,p.user_id===id ? p.card_count : 0)
      const own=await tx`select balance from public.wallets`
      const receipts=await tx`select balance_after,received,table_fee from public.game_receipts`
      const [{direct,table_chat}]=await tx`select (select count(*)::int from public.chat_messages) as direct,
        (select count(*)::int from public.game_messages) as table_chat`
      assert(own.length===1 && receipts.length===1 && table_chat===1 && direct===(i<2?1:0))
      snapshots.push({state,balance:own[0].balance,receipt:receipts[0]})
    })
  }
  const remaining=snapshots.flatMap(({state},i)=>state.players.find(p=>p.user_id===ids[i]).hand)
  assert(remaining.length===34 && new Set(remaining).size===34)
  const forbidden = operation=>assert.rejects(operation,error=>error.code==='42501')
  await forbidden(actor(sql,outsider,tx=>tx`select public.get_table_state(${game})`))
  await forbidden(actor(sql,ids[0],tx=>tx`select count(*) from private.table_offers`))
  await forbidden(actor(sql,ids[0],tx=>tx`update public.wallets set balance=balance where false`))
  await forbidden(actor(sql,ids[0],tx=>tx`select public.process_expired_turns()`))
  await forbidden(sql.begin(async tx=>{
    await tx`set local role anon`
    await tx`select public.random_table()`
  }))
  const [outside]=await actor(sql,outsider,tx=>tx`select
    (select count(*)::int from public.game_messages) as chat,
    (select count(*)::int from public.chat_messages) as direct,
    (select count(*)::int from public.game_receipts) as receipts,
    (select count(*)::int from public.wallets) as wallets`)
  assert(!outside.chat && !outside.direct && !outside.receipts && outside.wallets===1)
  return snapshots
}

async function ledger(sql) {
  const [{to}]=await sql`select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as to`
  const result=await report(sql,[{from:'2000-01-01T00:00:00Z',to}])
  assert.equal(result.status,'RECONCILED')
  const {closing,pendingAtEnd,tableFees,receipts,settlements}=result.periods[0]
  return {closing,pending:pendingAtEnd,tableFees,receipts,settlements}
}

async function run(sql,restore) {
  const scenario=await setup(sql)
  const {game,guest,third,outsider,waiting,waitingHost,previous}=scenario
  phase='pre-backup checks'
  const before=await inspect(sql)
  const original=await views(sql,scenario)
  const balances=await ledger(sql)
  const rows=name=>before.tables[name].n
  assert(rows('private.table_offers')===3 && rows('private.game_effects')===1 &&
    rows('private.commission_effects')===1 && rows('public.game_receipts')===4 &&
    rows('public.game_moves')===46 && rows('public.audit_logs')>0)
  assert(balances.settlements===1 && balances.receipts===4 && balances.pending==='50.00')
  phase='cold copy and verification'
  const stopStart=now()
  let physical
  const db=await restore(paths=>{physical=transfer(paths)})
  const readyMs=elapsed(stopStart)
  phase='compare restored state'
  const after=await inspect(db)
  assert(isDeepStrictEqual(before,after))
  assert(isDeepStrictEqual(original,await views(db,scenario)))
  assert.deepEqual(await ledger(db),balances)
  const verifiedMs=elapsed(stopStart)
  phase='reject replay and continue'
  const [{retry}]=await actor(db,previous.id,tx=>tx`select public.process_play_card(
    ${game},${previous.card},${previous.id},${previous.turn}::text::timestamptz) as retry`)
  assert.match(retry.error,/O turno mudou/)
  assert.equal((await offer(db,guest,scenario.accepted,true)).state,'accepted')
  assert.equal((await offer(db,third,scenario.declined,true)).state,'declined')
  await actor(db,guest,tx=>tx`select public.send_game_message(${game},'Teste da mesa',${scenario.message})`)
  assert(isDeepStrictEqual(before,await inspect(db)))
  const decision=await offer(db,outsider,scenario.pending,false)
  assert(['declined','expired'].includes(decision.state))
  await actor(db,waitingHost,tx=>tx`select public.process_cancel_game(${waitingHost},${waiting})`)
  let automatic=0,firstMoveMs
  for(let i=6;i<40;i++) {
    if ((await play(db,game)).automatic) automatic++
    if (i===6) firstMoveMs=elapsed(stopStart)
  }
  phase='verify completed tables and credits'
  const [final]=await db`select
    (select count(*)::int from public.games where status='finished' and score_a+score_b=120) as finished,
    (select count(*)::int from public.games where status<>'finished') as unfinished,
    (select count(*)::int from public.game_moves) as moves,
    (select count(distinct card)::int from public.game_moves where game_id=${game}) as distinct_cards,
    (select count(*)::int from public.game_messages) as messages,
    (select count(*)::int from private.commission_effects) as commissions,
    (select count(*)::int from public.audit_logs where action='demo_random_table_decision') as decisions,
    (select count(*)::int from public.audit_logs where action='game_end') as ends,
    (select count(*)::int from private.table_offers where decision is null) as pending`
  assert(final.finished===2 && !final.unfinished && final.moves===80 && final.distinct_cards===40 &&
    final.messages===1 && final.commissions===2 && final.decisions===3 && final.ends===2 && !final.pending)
  const closed=await ledger(db)
  const cents=n=>BigInt(n.replace('.',''))
  assert(closed.settlements===2 && closed.receipts===8 && closed.pending==='0.00')
  assert.equal(cents(closed.closing)+cents(closed.tableFees),73032n)
  return {
    status:'PASS',measuredAt:new Date().toISOString(),target:'temporary-native-postgresql',synthetic:true,
    method:'cold physical copy to separate directory, no schema reinstall',postgresVersion:before.context.version,
    physical,timingMs:{fromStopToDatabaseReady:readyMs,fromStopToChecksPassed:verifiedMs,fromStopToNextMove:firstMoveMs},
    preserved:{tables:Object.keys(before.tables).length,privateTables:Object.keys(before.tables).filter(t=>t.startsWith('private.')).length,
      auditRows:rows('public.audit_logs'),roles:before.roles.length,policies:before.policies.length,
      routines:before.routines.length,columnGrants:before.columns.length,publicationEntries:before.publications.length,
      offers:3,settledGames:1,interruptedAtMove:6,remainingCards:34,privateViews:4,unchangedDeadline:true,
      deniedOperationsPerPass:5,ledger:balances},
    resumed:{staleMoveRefused:true,offerAndChatReplayUnchanged:true,pendingOfferDecision:decision.state,
      waitingTableRefunded:true,remainingMoves:34,automatic,finished:final.finished,moves:final.moves,
      pointsPerGame:120,openTables:0,ledger:closed,issued:'730.32',difference:'0.00'},
  }
}

async function main() {
  const args=process.argv.slice(2)
  assert(!args.length || (args.length===1 && args[0]==='--evidence'))
  phase='temporary native PostgreSQL'
  const result=await withIsolatedPostgres(run,{max:4,allowColdCopy:true})
  const text=JSON.stringify(result,null,2)+'\n'
  assert(!/@|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|eyJ|"(?:id|user_id|wallet_id|password|token|key)"/i.test(text))
  if (args.length) {
    const dir=path.join(__dirname,'../docs/gli/evidencias/continuidade')
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'recuperacao.json'),text,{flag:'wx'})
  }
  process.stdout.write(text)
}
main().catch(()=>{
  console.error(JSON.stringify({status:'FAIL',phase}))
  process.exitCode=1
})
