'use strict'
// Named recovery point on a disposable native PostgreSQL cluster. No service
// credentials, files supplied by a caller, network providers or real identities.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')
const {setTimeout:sleep} = require('node:timers/promises')
const {withIsolatedPostgres} = require('./isolated-postgres.cjs')
const {installCurrentMigrations,installCandidateMigrations,candidateNames} = require('./database-schema.cjs')
const candidate=process.argv[2]==='--candidate'

const point = 'sueca_fixture_before_extra_credit'
const hash = data => createHash('sha256').update(data).digest('hex')
const elapsed = start => Math.round(performance.now()-start)
const [owner, active, peer, admin] = Array.from({length:4},()=>randomUUID())
const preflight = fs.readFileSync(path.join(__dirname,'../docs/gli/preflight.sql'),'utf8')
let stage = 'setup'

// Read the base copy only from the verified cluster created by the harness.
// The WAL archive is separate, and includes the committed change AFTER the
// target too. Restoring to the end of the archive must fail the assertions.
function capture(root) {
  const dirs = [], files = new Map()
  const skip = new Set(['pg_wal','pg_stat_tmp','pg_notify','pg_snapshots',
    'pg_serial','pg_subtrans','pg_dynshmem','pg_replslot'])
  function visit(folder) {
    for (const entry of fs.readdirSync(folder,{withFileTypes:true})) {
      const file = path.join(folder,entry.name)
      const key = path.relative(root,file)
      assert(!entry.isSymbolicLink())
      if (entry.isDirectory()) {
        dirs.push(key)
        if (!skip.has(key)) visit(file)
      } else {
        assert(entry.isFile())
        if (['postmaster.pid','postmaster.opts','current_logfiles'].includes(key) ||
            entry.name==='pg_internal.init') continue
        files.set(key,fs.readFileSync(file))
      }
    }
  }
  visit(root)
  assert(files.has('PG_VERSION') && files.has(path.join('global','pg_control')))
  assert(!files.has('backup_label') && !files.has('recovery.signal'))
  return {dirs,files}
}

async function baseBackup(sql) {
  const conn = await sql.reserve()
  try {
    const [{dir,version}] = await conn`SELECT current_setting('data_directory') AS dir,
      current_setting('server_version_num')::int AS version`
    const root = fs.realpathSync(dir)
    assert.equal(path.dirname(path.dirname(root)),fs.realpathSync(os.tmpdir()))
    assert(path.basename(path.dirname(root)).startsWith('sueca-pg-'))
    assert.equal(path.basename(root),'data')
    const [{first}] = await conn`SELECT pg_walfile_name(pg_backup_start('sueca_fixture',true)) AS first`
    let copy
    try {
      copy = capture(root)
    } finally {
      const [stop] = await conn`SELECT labelfile,spcmapfile FROM pg_backup_stop(false)`
      assert(!stop.spcmapfile && stop.labelfile.includes(first))
      if (copy) copy.files.set('backup_label',Buffer.from(stop.labelfile))
    }
    return {...copy,root,first,version}
  } finally { conn.release() }
}

async function archive(sql, copy) {
  const [{last}] = await sql`SELECT pg_walfile_name(pg_switch_wal()) AS last`
  const dir = path.join(copy.root,'pg_wal')
  assert(!fs.lstatSync(dir).isSymbolicLink())
  const wal = fs.readdirSync(dir).filter(name=>/^[A-F0-9]{24}$/.test(name) &&
    name>=copy.first && name<=last).sort()
  assert.equal(wal[0],copy.first)
  assert.equal(wal.at(-1),last)
  copy.dirs.push('fixture_wal')
  for (const name of wal) {
    const file = path.join(dir,name)
    assert(fs.lstatSync(file).isFile())
    copy.files.set(path.join('fixture_wal',name),fs.readFileSync(file))
  }
  return wal.length
}

function restoreFiles({source,restored},copy) {
  assert.equal(source,copy.root)
  assert(!fs.existsSync(restored))
  fs.mkdirSync(restored,{mode:0o700})
  for (const dir of copy.dirs) fs.mkdirSync(path.join(restored,dir),{mode:0o700})
  for (const [name,data] of copy.files) {
    const file = path.join(restored,name)
    fs.writeFileSync(file,data,{flag:'wx',mode:0o600})
    assert.equal(hash(fs.readFileSync(file)),hash(data))
  }
  const command = process.platform==='win32'
    ? 'copy /B /Y "fixture_wal\\\\%f" "%p"'
    : 'cp "fixture_wal/%f" "%p"'
  fs.appendFileSync(path.join(restored,'postgresql.auto.conf'),
    "\nrestore_command = '"+command+"'\nrecovery_target_name = '"+point+
    "'\nrecovery_target_action = 'promote'\n")
  fs.writeFileSync(path.join(restored,'recovery.signal'),'',{flag:'wx',mode:0o600})
}

function asUser(sql,id,run,aal='aal1') {
  return sql.begin(async tx=>{
    await tx`SET LOCAL ROLE authenticated`
    await tx`SELECT set_config('request.jwt.claim.sub',${id},true),
      set_config('request.jwt.claim.role','authenticated',true),
      set_config('request.jwt.claims',${JSON.stringify({aal})},true)`
    return run(tx)
  })
}
const credit = (sql,id,amount=50)=>asUser(sql,id,tx=>tx`SELECT public.process_deposit(${id},${amount})`,candidate?'aal2':'aal1')

async function seed(sql) {
  for (const [i,id] of [owner,active,peer,admin].entries()) {
    const name = ['Demo Holder','Demo Participant','Demo Observer','Demo Reviewer'][i]
    await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
      VALUES(${id},${'fixture-'+i+'@example.invalid'},jsonb_build_object(
      'birth_date','1990-01-01','full_name',${name}::text),now())`
    await asUser(sql,id,tx=>tx`SELECT public.confirm_demo_eligibility('MZ',true)`)
    if (i>=2) continue
    const front = id+'/test/front.jpg', back = id+'/test/back.jpg'
    await sql`INSERT INTO public.profile_identity_documents(user_id,full_name,document_number,
      birth_date,expiry_date,front_path,back_path,consent_version,photo_present)
      VALUES(${id},${name},${'FIXTURE-'+i},'1990-01-01',current_date+365,${front},${back},
      'bi-storage-gemini-2026-10-13',true)`
    await sql`INSERT INTO storage.objects(bucket_id,name)
      VALUES ('identity-documents',${front}),('identity-documents',${back})`
  }
  await sql`UPDATE public.profiles SET role='admin' WHERE id=${admin}`
  if(candidate) {
    await sql.begin(tx=>installCandidateMigrations(source=>
      tx.unsafe(source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gmi,'')).simple()))
    await assert.rejects(credit(sql,active),/IDENTITY_REQUIRED/)
    for (const id of [owner,active]) {
      const [{revision}]=await sql`select revision from public.profile_identity_documents where user_id=${id}`
      await asUser(sql,admin,tx=>tx`select public.review_identity_document(${id},${revision},'confirmed')`,'aal2')
    }
    await asUser(sql,active,tx=>tx`select public.set_player_limit('stake',5,0)`,'aal2')
  }
}

async function snapshot(sql) {
  return sql.begin('isolation level repeatable read read only',async tx=>{
    await tx`SET LOCAL TIME ZONE 'UTC'`
    const tables = await tx`SELECT schemaname||'.'||tablename AS name FROM pg_tables
      WHERE schemaname IN ('public','private','auth','storage','dashboard_internal') ORDER BY 1`
    const result = {}
    for (const {name} of tables) {
      const rows = await tx`SELECT to_jsonb(t)::text AS contents FROM ${tx(name)} t ORDER BY 1`
      result[name] = {rows:rows.length,sha256:hash(JSON.stringify(rows))}
    }
    return result
  })
}

async function verify(sql) {
  const checks = await sql.unsafe(preflight)
  assert.equal(checks.length,27)
  assert(!checks.some(row=>/ausente|rever permissões|verificar tabela/i.test(row.state)))
  const [stored] = await sql`SELECT
    (SELECT count(*)::int FROM public.profile_identity_documents WHERE
      NOT authenticity_verified AND photo_present) AS documents,
    (SELECT count(*)::int FROM storage.objects WHERE bucket_id='identity-documents') AS metadata,
    (SELECT public FROM storage.buckets WHERE id='identity-documents') AS exposed,
    (SELECT count(*)::int FROM private.participation_controls WHERE excluded_until>now()) AS paused,
    (SELECT count(*)::int FROM public.audit_logs WHERE action='demo_self_exclusion') AS pauses,
    (SELECT count(*)::int FROM public.transactions WHERE type='deposit') AS deposits,
    (SELECT count(*)::int FROM public.wallets w WHERE w.balance IS DISTINCT FROM
      (SELECT sum(t.amount) FROM public.transactions t WHERE t.wallet_id=w.id)) AS mismatches,
    (SELECT count(*)::int FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND prosecdef AND (has_function_privilege('authenticated',oid,'execute')
      OR has_function_privilege('anon',oid,'execute'))) AS "exposedDefiners",
    (SELECT sum(balance)::text FROM public.wallets) AS credits`
  assert.deepEqual(stored,{documents:2,metadata:4,exposed:false,paused:1,pauses:1,
    deposits:1,mismatches:0,exposedDefiners:0,credits:'450.00'})
  const visible = (id,aal)=>asUser(sql,id,async tx=>{
    const [{docs,objects}] = await tx`SELECT
      (SELECT count(*)::int FROM public.profile_identity_documents) AS docs,
      (SELECT count(*)::int FROM storage.objects WHERE bucket_id='identity-documents') AS objects`
    assert.equal(objects,0)
    return docs
  },aal)
  assert.equal(await visible(owner),candidate?0:1)
  if(candidate) {
    assert.equal(await visible(owner,'aal2'),1)
    await assert.rejects(asUser(sql,active,tx=>tx`select public.process_deposit(${active},50)`,'aal1'),/IDENTITY_REQUIRED/)
    await assert.rejects(asUser(sql,active,tx=>tx`select public.process_create_game(${active},10)`,'aal2'),{code:'P7110'})
    assert.equal((await sql`select from public.profile_identity_documents
      where review_status='approved' and reviewed_by=${admin}`).length,2)
  }
  assert.equal(await visible(peer,'aal2'),0)
  assert.equal(await visible(admin),0)
  assert.equal(await visible(admin,'aal2'),2)
  const controls = tx=>tx`SELECT user_id FROM public.admin_participation_controls()
    WHERE excluded_until>now()`
  await assert.rejects(asUser(sql,admin,controls),{code:'42501'})
  const paused = await asUser(sql,admin,controls,'aal2')
  assert.equal(paused.length,1)
  assert.equal(paused[0].user_id,owner)
  await assert.rejects(credit(sql,peer),{code:'P0001',message:/^IDENTITY_REQUIRED:/})
  await assert.rejects(credit(sql,owner),{code:'42501'})
  await assert.rejects(asUser(sql,owner,tx=>tx`SELECT public.process_create_game(${owner},10)`),{code:'42501'})
  await assert.rejects(asUser(sql,peer,tx=>tx`SELECT * FROM private.participation_controls`),{code:'42501'})
  return stored
}

async function exercise(sql,restore) {
  const started = new Date().toISOString()
  stage = 'synthetic identity metadata'
  await seed(sql)
  stage = 'online physical base backup'
  const initial = performance.now()
  const copy = await baseBackup(sql)
  const backupMs = elapsed(initial)
  stage = 'commit credit and pause after backup'
  await credit(sql,owner)
  await asUser(sql,owner,tx=>tx`SELECT public.self_exclude_demo(7)`)
  const before = await verify(sql)
  const expected = await snapshot(sql)
  stage = 'named recovery point'
  const [{target}] = await sql`SELECT pg_create_restore_point(${point})::text AS target`
  await credit(sql,active)
  const [{credits}] = await sql`SELECT sum(balance)::text AS credits FROM public.wallets`
  assert.equal(credits,'500.00')
  const segments = await archive(sql,copy)
  stage = 'WAL replay to named target'
  const start = performance.now()
  const recovered = await restore(paths=>restoreFiles(paths,copy))
  // A standby can already serve a read-only query before reaching the target.
  while ((await recovered`SELECT pg_is_in_recovery() AS pending`)[0].pending) {
    assert(elapsed(start)<60000)
    await sleep(100)
  }
  const readyMs = elapsed(start)
  stage = 'promotion, table comparison and account rights'
  const [{promoted,replayed}] = await recovered`SELECT NOT pg_is_in_recovery() AS promoted,
    pg_last_wal_replay_lsn()=${target}::pg_lsn AS replayed`
  assert(promoted && replayed)
  assert.deepEqual(await snapshot(recovered),expected)
  assert.deepEqual(await verify(recovered),before)
  const checksMs = elapsed(start)
  stage = 'new authorised transaction on restored cluster'
  await credit(recovered,active,75)
  const [after] = await recovered`SELECT sum(balance)::text AS credits,
    (SELECT count(*)::int FROM public.transactions WHERE type='deposit') AS deposits,
    (SELECT count(*)::int FROM public.audit_logs WHERE action='test_credit') AS posted,
    count(*) FILTER(WHERE balance IS DISTINCT FROM
    (SELECT sum(amount) FROM public.transactions WHERE wallet_id=w.id))::int AS mismatches
    FROM public.wallets w`
  assert.deepEqual(after,{credits:'525.00',deposits:2,posted:2,mismatches:0})
  const writeMs = elapsed(start)
  return {status:'PASS',started,finished:new Date().toISOString(),target:'local-native-postgresql',
    synthetic:true,postgres:copy.version,
    method:'physical base backup and WAL replay to named restore point',
    verifiedFiles:copy.files.size,walSegments:segments,restoredTables:Object.keys(expected).length,
    timesMs:{backup:backupMs,stopToReady:readyMs,stopToChecks:checksMs,stopToWrite:writeMs},
    controls:27,adminMfaSimulated:true,pausedEntryDenied:true,missingDocumentDenied:true,
    beforeStopCredits:credits,atRestorePoint:before,afterNewCredit:after}
}

async function main() {
  assert.equal(process.argv.length,candidate?3:2)
  const versions = []
  await installCurrentMigrations(async()=>{},{identity:true,onApplied:name=>versions.push(name)})
  const result = await withIsolatedPostgres(exercise,{max:2,identity:true,allowColdCopy:true})
  result.lastMigration = candidate?candidateNames.at(-1):versions.at(-1)
  if(candidate) result.candidateChecks={playerMfaSimulated:true,limitsEnforced:true,independentDecisions:2,imagesRestored:false}
  result.scriptSha256 = hash(fs.readFileSync(__filename,'utf8').replace(/\r\n/g,'\n'))
  process.stdout.write(JSON.stringify(result,null,2)+'\n')
}
main().catch(error=>{
  console.error(JSON.stringify({status:'FAIL',stage,code:error.code}))
  process.exitCode = 1
})
