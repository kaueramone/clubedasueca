// node tests/gli-upgrade.cjs — two temporary PostgreSQL clusters per baseline variant.
// stdout contains aggregate results only. No Supabase connection or real users.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { installCurrentMigrations, installCandidateMigrations, candidateNames } = require('./database-schema.cjs');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');

const baseline = '20261229204000_single_game_start';
const migrations = path.join(__dirname, '../supabase/migrations');
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => sha(JSON.stringify(value));
let stage = 'fresh installation';

// Use PostgreSQL text so JS cannot truncate timestamps or round amounts.
async function records(sql, upgraded, candidate=false) {
  const tables = await sql`SELECT schemaname||'.'||tablename AS name FROM pg_tables
    WHERE schemaname IN ('public','private','dashboard_internal','auth','storage') ORDER BY 1`;
  const result = {};
  for (const { name } of tables) {
    const rows = candidate && name === 'public.games'
      ? await sql`SELECT (to_jsonb(t)-'suspended_at'-'suspension_revision')::text AS data FROM games t ORDER BY 1`
      : candidate && name === 'public.profile_identity_documents'
      ? await sql`SELECT (to_jsonb(t)-'review_status'-'reviewed_at'-'reviewed_by'-'review_reason')::text AS data
        FROM public.profile_identity_documents t ORDER BY 1`
      : upgraded && name === 'public.live_conversations'
      ? await sql`SELECT (to_jsonb(t)-'game_id')::text AS data FROM live_conversations t ORDER BY 1`
      : await sql`SELECT to_jsonb(t)::text AS data FROM ${sql(name)} t ORDER BY 1`;
    result[name] = { rows: rows.length, digest: digest(rows) };
  }
  return result;
}

// Keep physical routine identities for comparisons within a cluster only.
async function catalog(sql) {
  const schemas = ['dashboard_internal', 'private', 'public'];
  const functions = await sql`SELECT p.oid::text AS oid,
    n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')' AS signature,
    pg_get_function_arguments(p.oid) AS arguments, pg_get_function_result(p.oid) AS result,
    p.proowner::regrole::text AS owner, p.prosecdef AS definer, p.proacl::text AS acl,
    has_function_privilege('anon',p.oid,'execute') AS anon,
    has_function_privilege('authenticated',p.oid,'execute') AS authenticated,
    has_function_privilege('service_role',p.oid,'execute') AS service,
    pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname=ANY(${schemas}::text[]) AND p.prokind='f' ORDER BY 2`;
  const details = {
    routines: functions.map(({ oid, definition, ...contract }) => ({ ...contract, sha256: sha(definition) })),
    namespaces: await sql`SELECT nspname, nspowner::regrole::text AS owner, nspacl::text AS acl
      FROM pg_namespace WHERE nspname=ANY(${schemas}::text[]) ORDER BY 1`,
    grants: await sql`SELECT n.nspname,coalesce(r.rolname,'PUBLIC') AS grantee,
      a.privilege_type,a.is_grantable,a.grantor::regrole::text AS grantor
      FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
      LEFT JOIN pg_roles r ON r.oid=a.grantee
      WHERE n.nspname=ANY(${schemas}::text[]) ORDER BY 1,2,3,4,5`,
    relations: await sql`SELECT n.nspname,c.relname,c.relkind,c.relowner::regrole::text AS owner,
      c.relacl::text AS acl,c.relrowsecurity,c.relforcerowsecurity,
      CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid) END AS definition
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=ANY(${schemas}::text[]) AND c.relkind IN ('r','p','v','m','S') ORDER BY 1,2`,
    columns: await sql`SELECT n.nspname,c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
      a.attnum,a.attnotnull,a.attacl::text AS acl,pg_get_expr(d.adbin,d.adrelid) AS value
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
      WHERE n.nspname=ANY(${schemas}::text[]) AND c.relkind IN ('r','p','v','m')
      AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1,2,a.attnum`,
    constraints: await sql`SELECT n.nspname,c.conrelid::regclass::text AS relation,c.conname,
      c.convalidated,pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
      WHERE n.nspname=ANY(${schemas}::text[]) ORDER BY 1,2,3`,
    triggers: await sql`SELECT n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS definition
      FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname=ANY(${schemas}::text[]) AND NOT t.tgisinternal ORDER BY 1,2,3`,
    indexes: await sql`SELECT schemaname,tablename,indexname,indexdef FROM pg_indexes
      WHERE schemaname=ANY(${schemas}::text[]) ORDER BY 1,2,3`,
    policies: await sql`SELECT * FROM pg_policies WHERE schemaname=ANY(${schemas}::text[]) ORDER BY 1,2,3`,
  };
  return { details, oids: new Map(functions.map(f => [f.signature,f.oid])) };
}

function compare(before, current, clean) {
  for (const [type, rows] of Object.entries(clean.details)) {
    assert.equal(digest(current.details[type]), digest(rows), `clean install differs in ${type}`);
  }
  const lookup = new Map(current.details.routines.map(r => [r.signature, r]));
  const changed = [];
  const isolated = new Map();
  for (const { sha256, ...legacy } of before.details.routines) {
    const { signature } = legacy;
    assert.equal(current.oids.get(signature), before.oids.get(signature), `routine replaced or lost: ${signature}`);
    const { sha256: newHash, ...now } = lookup.get(signature);
    if (signature.startsWith('public.') && legacy.definer && legacy.authenticated) {
      assert.deepEqual(now, { ...legacy, definer:false }, signature);
      isolated.set(signature.replace(/^public\./, 'dashboard_internal.'),legacy);
    } else assert.deepEqual(now, legacy, `routine contract changed: ${signature}`);
    if (newHash !== sha256) changed.push(signature);
  }
  assert.deepEqual(current.details.relations, before.details.relations);
  assert.equal(isolated.size,before.oids.has('public.identity_credit_status()') ? 29 : 28);
  const denied = current.details.policies.filter(p => p.schemaname==='private' &&
    ['deny_browser_participation','deny_browser_offers'].includes(p.policyname));
  assert.deepEqual(denied.map(p=>p.tablename),['participation_controls','table_offers']);
  for (const p of denied) {
    assert.equal(p.permissive,'RESTRICTIVE');
    assert.equal(p.cmd,'ALL');
    assert.equal(p.qual,'false');
    assert.equal(p.with_check,'false');
  }
  assert.deepEqual(current.details.policies.filter(p=>!denied.includes(p)), [...before.details.policies]);
  const introduced = grant => grant.nspname === 'dashboard_internal' &&
    grant.grantee === 'service_role' && grant.privilege_type === 'USAGE' && !grant.is_grantable;
  assert.equal(current.details.grants.filter(introduced).length,1);
  assert.deepEqual(current.details.grants.filter(g => !introduced(g)), [...before.details.grants]);
  const added = current.details.routines.filter(f => !before.oids.has(f.signature));
  for (const f of added) {
    assert.equal(f.anon, false, f.signature);
    if (isolated.has(f.signature)) {
      const previous = isolated.get(f.signature);
      for (const attr of ['definer','authenticated','service','owner','arguments','result'])
        assert.deepEqual(f[attr],previous[attr],f.signature);
      isolated.delete(f.signature);
      continue;
    }
    assert.equal(f.authenticated, f.signature.endsWith('.create_game_support_ticket(uuid, text, text)'), f.signature);
    assert.equal(f.service, f.signature === 'dashboard_internal.expire_table_offers()', f.signature);
  }
  assert.equal(isolated.size,0,'missing internal function');
  return {
    cleanMatch: true, sha256: digest(current.details),
    compared: Object.fromEntries(Object.entries(current.details).map(([k,v]) => [k,v.length])),
    legacyRoutineIdentitiesAndContracts: before.oids.size,
    addedSchemaUsage: 'dashboard_internal for service_role',
    changedDefinitions: changed, additions: added.map(f => f.signature),
  };
}

async function exercise(sql, clean, candidate) {
  stage = '204000 baseline';
  const [{ version }] = await sql`SELECT version()`;
  const before = await catalog(sql);
  assert(!before.details.columns.some(c => c.relname === 'live_conversations' && c.attname === 'game_id'));
  assert(!before.oids.has('dashboard_internal.expire_table_offers()'));
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'upgrade-'||i||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Upgrade'||i),now()
    FROM generate_series(1,17) i RETURNING id`;
  const ids = users.map(u => u.id);
  const actor = (i, request, aal = 'aal1') => sql.begin(async tx => {
    await tx`SET LOCAL ROLE authenticated`;
    await tx`SELECT set_config('request.jwt.claim.sub',${ids[i]},true),
      set_config('request.jwt.claim.role','authenticated',true),
      set_config('request.jwt.claims',${JSON.stringify({ aal })},true)`;
    const [row] = await request(tx);
    return row?.r;
  });
  const join = (i, game) => actor(i, tx => tx`SELECT public.process_join_game(${ids[i]},${game},NULL) r`);
  const start = async (host, seats) => {
    const result = await actor(host, tx => tx`SELECT public.process_create_game(${ids[host]},10) r`);
    assert(result.success && result.game_id);
    for (let i = host+1; i < host+seats; i++) assert((await join(i,result.game_id)).success);
    return result.game_id;
  };
  async function play(game, count) {
    for (let n = 0; n < count; n++) {
      const [{ player }] = await sql`SELECT p.user_id AS player FROM games g JOIN game_players p
        ON p.game_id=g.id AND p.position=g.current_turn WHERE g.id=${game} AND g.status='playing'`;
      const i = ids.indexOf(player);
      const state = await actor(i, tx => tx`SELECT public.get_table_state(${game}) r`);
      const hand = state.players.find(p => p.user_id === player).hand;
      const lead = state.game.current_trick_cards[0]?.card.split('-')[0];
      const card = hand.find(c => c.split('-')[0] === lead) ?? hand[0];
      const move = await actor(i, tx => tx`SELECT public.process_play_card(
        p_game_id=>${game}, p_card=>${card}, p_acting_user_id=>${player},
        p_expected_turn=>${state.game.turn_started_at}::text::timestamptz) r`);
      assert(move.success, 'manual play refused');
    }
  }
  const offer = (i, token = null, accept = null) =>
    actor(i, tx => tx`SELECT public.random_table(p_offer=>${token},p_accept=>${accept}) r`);
  const scheduler = () => sql.begin(async tx => {
    await tx`SET LOCAL ROLE service_role`;
    await tx`SELECT set_config('request.jwt.claim.role','service_role',true)`;
    const [{ r }] = await tx`SELECT public.process_expired_turns() r`;
    assert.equal(r.processed + r.failed, 0);
    return r;
  });
  const status = (ticket, next, aal='aal2') => actor(16, tx =>
    tx`SELECT public.set_support_ticket_status(p_conversation_id=>${ticket},p_status=>${next}) r`, aal);
  const reply = (i, ticket) => actor(i, tx =>
    tx`SELECT public.append_support_message(p_conversation_id=>${ticket},p_message=>'Teste local') r`,
    i === 16 ? 'aal2' : 'aal1');
  const exclude = i => actor(i, tx => tx`SELECT public.self_exclude_demo(p_days=>1) r`);

  for (const i of ids.keys()) await actor(i, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true)`);
  await sql`UPDATE profiles SET role='admin' WHERE id=${ids[16]}`;
  const paid = await start(0,4);
  await play(paid,40);
  const subject = 'Mesa ' + paid;
  const legacy = await actor(0, tx => tx`SELECT public.create_support_ticket(${subject},'Teste original') r`);
  assert.equal((await status(legacy,'active')).agent_id,ids[16]);
  await reply(16,legacy);
  assert.equal((await status(legacy,'resolved')).status,'resolved');
  const active = await start(4,4);
  await play(active,7);
  const waiting = await start(8,3);
  const refused = await offer(12);
  assert.equal((await offer(12,refused.id,false)).state,'declined');
  const pending = await offer(11);
  assert(pending.id && pending.occupied === 3);
  const spare = await start(13,3);
  await exclude(14);
  assert.equal((await scheduler()).expired_offers, undefined);
  const original = await records(sql,false);
  assert.equal(original['public.game_receipts'].rows, 4);
  assert.equal(original['public.game_moves'].rows, 47);
  assert.equal(original['private.table_offers'].rows, 2);
  assert.equal(original['public.game_players'].rows, 14);
  const archive = () => sql`SELECT to_jsonb(r)::text AS data FROM game_receipts r WHERE game_id=${paid} ORDER BY 1`;
  const receipts = await archive();
  assert.equal(receipts.length, 4);

  stage = 'apply exact SQL files after baseline';
  const applied = [];
  const connection = await sql.reserve();
  try {
    await installCurrentMigrations(source => connection.unsafe(source).simple(), {
      after: baseline,
      onApplied: (name, source) => applied.push({ name, sha256: sha(source) }),
    });
  } finally {
    connection.release();
  }
  const expected = fs.readdirSync(migrations)
    .filter(name => /^\d{14}_.*\.sql$/.test(name) && name.slice(0,14) > baseline.slice(0,14))
    .sort().map(name => name.slice(0,-4));
  // The candidate requires the identity schema and all tables to be drained.
  assert.deepEqual([...applied.map(m => m.name),...candidateNames],expected);
  stage = 'preserved rows and catalog parity';
  assert.deepEqual(await records(sql,true), original);
  assert.equal((await sql`SELECT game_id FROM live_conversations WHERE id=${legacy}`)[0].game_id,null);
  const parity = compare(before,await catalog(sql),clean);

  stage = 'continued admissions, audit and scheduler';
  assert.equal((await scheduler()).expired_offers,0);
  await assert.rejects(actor(12, tx => tx`SELECT public.process_expired_turns() r`), { code: '42501' });
  assert.equal((await offer(12,refused.id,true)).state,'declined');
  assert.equal((await offer(11)).id,pending.id);
  await sql`UPDATE private.app_config SET mode='paused'`;
  await assert.rejects(offer(11,pending.id,true), { code: 'P0001', message: /Créditos de teste indisponíveis/ });
  await sql`UPDATE private.app_config SET mode='beta'`;
  const acceptance = await offer(11,pending.id,true);
  assert.deepEqual(acceptance, { state:'accepted', game_id:waiting });
  assert.deepEqual(await offer(11,pending.id,true),acceptance);
  const debits = await sql`SELECT FROM transactions t JOIN wallets w ON w.id=t.wallet_id
    WHERE w.user_id=${ids[11]} AND w.balance=90 AND t.reference_id=${waiting} AND t.type='bet' AND t.amount=-10`;
  assert.equal(debits.length,1);
  const hands = await sql`SELECT hand FROM game_players WHERE game_id=${waiting}`;
  assert.equal(hands.length,4);
  assert(hands.every(r => r.hand.length === 10));
  assert.equal(new Set(hands.flatMap(h => h.hand)).size,40);
  const [decisions] = await sql`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE o.id=${refused.id} AND a.details->>'decision'='declined'
      AND NOT (a.details?'source'))::int AS legacy,
    count(*) FILTER(WHERE o.id=${pending.id} AND a.details->>'decision'='accepted'
      AND a.details->>'source'='request' AND a.created_at=o.decided_at)::int AS current
    FROM audit_logs a JOIN private.table_offers o ON a.details->>'offer'=o.id::text
    WHERE a.action='demo_random_table_decision' AND a.entity_id=o.game_id AND a.user_id=o.user_id`;
  assert.deepEqual(decisions,{ total:2,legacy:1,current:1 });

  stage = 'pre-existing pause and refunds';
  const preJoin = await records(sql,true);
  await assert.rejects(join(12,spare), { code:'P7103' });
  assert.deepEqual(await records(sql,true),preJoin);
  await exclude(13);
  assert.equal((await sql`SELECT FROM games WHERE id=${spare}`).length,0);
  assert.equal((await sql`SELECT FROM wallets WHERE user_id=ANY(${ids.slice(13,16)}::uuid[]) AND balance=100`).length,3);

  stage = 'ticket compatibility';
  await reply(0,legacy);
  assert.equal((await status(legacy,'active')).status,'active');
  await actor(16,tx => tx`SELECT public.resolve_support_ticket(${legacy})`, 'aal2');
  const linked = await actor(0, tx => tx`SELECT public.create_game_support_ticket(
    p_game_id=>${paid}, p_subject=>${subject}, p_message=>'Verificar resultado') r`);
  await assert.rejects(status(linked,'active','aal1'), { code:'42501' });
  assert.equal((await status(linked,'active')).status,'active');
  await assert.rejects(status(linked,'resolved'), { code:'P7102' });
  await reply(16,linked);
  assert.equal((await status(linked,'resolved')).status,'resolved');
  assert.equal((await sql`SELECT FROM live_conversations WHERE status='resolved' AND
    ((id=${legacy} AND game_id IS NULL) OR (id=${linked} AND game_id=${paid}))`).length,2);

  stage = 'resume, settle and reconcile';
  await play(active,33);
  await play(waiting,40);
  assert.deepEqual(await archive(),receipts);
  const [ledger] = await sql`SELECT
    (SELECT count(*)::int FROM games WHERE status='finished' AND score_a+score_b=120) AS completed,
    (SELECT count(*)::int FROM games WHERE status<>'finished') AS open,
    (SELECT count(*)::int FROM game_moves) AS moves,
    (SELECT count(*)::int FROM private.game_effects) AS settlements,
    (SELECT count(*)::int FROM game_receipts) AS receipts,
    (SELECT count(*)::int FROM transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM transactions WHERE reference_id=${spare} AND type='refund') AS waiting_refunds,
    (SELECT count(*)::int FROM wallets w WHERE balance IS DISTINCT FROM
      (SELECT sum(amount) FROM transactions t WHERE t.wallet_id=w.id)) AS mismatches,
    ((SELECT sum(balance) FROM wallets)+(SELECT coalesce(sum(amount),0) FROM house_revenue))::text AS credits`;
  assert.deepEqual({ ...ledger,credits:Number(ledger.credits) },{ completed:3,open:0,moves:120,settlements:3,
    receipts:12,debits:15,waiting_refunds:3,mismatches:0,credits:ids.length*100 });
  let finalParity
  if (candidate) {
    stage = 'candidate on settled legacy data'
    await sql`insert into public.profile_identity_documents(user_id,revision,full_name,document_number,
      birth_date,expiry_date,country,document_type,source,front_path,consent_version,photo_present)
      select id,gen_random_uuid(),full_name,'TESTEANTERIOR',birth_date,'2099-12-31','MOZ','passport',
      'gemini_server_extraction',id::text||'/anterior/front.jpg','bi-storage-gemini-2026-10-13',true
      from public.profiles where id=${ids[0]}`
    const snapshot = await records(sql,false)
    await migrateCandidate(sql,applied)
    const after = await records(sql,false,true)
    assert.equal((await sql`select from public.games where suspended_at is not null or suspension_revision<>0`).length,0)
    assert.equal((await sql`select from public.profile_identity_documents where review_status='pending'
      and reviewed_at is null and reviewed_by is null and review_reason is null`).length,1)
    for (const [table,rows] of Object.entries(snapshot)) assert.deepEqual(after[table],rows,table)
    assert.deepEqual(applied.map(m => m.name),expected)
    const current = await catalog(sql)
    for (const [type,rows] of Object.entries(candidate.details))
      assert.equal(digest(current.details[type]),digest(rows),'candidate differs in '+type)
    await assert.rejects(start(0,1),{code:'P7120'})
    finalParity = {sha256:digest(current.details),cleanMatch:true,admissionDenied:true,
      preservedTables:Object.keys(snapshot).length}
  }
  return { version, baseline, applied, parity, finalParity,
    preserved: { tables:Object.keys(original).length, rows:Object.values(original).reduce((n,t) => n+t.rows,0),
      accounts:ids.length, finished:1, playing:1, movesInProgress:7, waiting:2,
      priorReceipts:receipts.length, priorAuditEvents:original['public.audit_logs'].rows },
    postUpgrade: { oldPauseBlockedFinalSeat:true, hostPauseRefundedAll:true, decisions,
      retriedAcceptanceSingleDebit:true, watchdogInvoked:true, linkedResolutionRequiredReply:true,
      generalTicketReopenedAndResolved:true, aal1Denied:true, originalReceiptsUnchanged:true },
    ledger };
}

async function migrateCandidate(sql,applied) {
  const connection = await sql.reserve()
  try {
    let i=0
    await installCandidateMigrations(async source=>{
      await connection.unsafe(source).simple()
      applied.push({name:candidateNames[i++],sha256:sha(source)})
    })
  } finally {connection.release()}
}
async function main() {
  const started = performance.now();
  for (const identity of [false,true]) {
    const {clean,candidate} = await withIsolatedPostgres(async sql=>{
      const clean=await catalog(sql)
      if(!identity)return {clean}
      await migrateCandidate(sql,[])
      return {clean,candidate:await catalog(sql)}
    },{max:2,identity})
    stage = 'provisioning baseline';
    const result = await withIsolatedPostgres(sql => exercise(sql,clean,candidate),{ max:2,through:baseline,identity });
    console.log(JSON.stringify({ measuredAt:new Date().toISOString(),elapsedMs:Math.round(performance.now()-started),
      target:'disposable-native-postgresql',identity,...result },null,2));
  }
}
main().catch(error => {
  console.error('FAIL gli-upgrade:',stage,error.code,error.message,error.where ?? '');
  process.exitCode = 1;
});
