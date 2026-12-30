// Functional fault injection only. This harness accepts no URL and creates its
// own native cluster. Replacements roll back with each failed transaction.
// The write counter exists only in this throwaway cluster.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { withIsolatedPostgres } = require('./isolated-postgres.cjs')

const root = path.join(__dirname,'..')
const evidence = path.join(root,'docs/gli/evidencias')
const prior = path.join(evidence,'entregas/amostra')
const report = path.join(evidence,'continuidade/baralho.json')
const migration = '20261229220300_validate_deck.sql'
const hash = data => createHash('sha256').update(data).digest('hex')
const faces = ['hearts','diamonds','clubs','spades'].flatMap(suit =>
  ['2','3','4','5','6','Q','J','K','7','A'].map(rank => suit + '-' + rank))

function checkFaces(cards) {
  assert.equal(cards.length,40)
  assert.equal(new Set(cards).size,40)
  assert(cards.every(card=>faces.includes(card)))
}

function previousSample() {
  const manifest = JSON.parse(fs.readFileSync(path.join(prior,'manifesto.json'),'utf8'))
  assert.equal(manifest.function,'private.secure_sueca_deck()')
  const sample = fs.readFileSync(path.join(prior,'baralhos.jsonl'))
  assert.equal(hash(sample),manifest.sha256)
  const lines=sample.toString('utf8').split('\n')
  assert.equal(lines.pop(),'')
  assert.equal(lines.length,manifest.count)
  assert.equal(lines.length,1000)
  for(const line of lines) checkFaces(JSON.parse(line))
  return { manifest:'entregas/amostra/manifesto.json',generatedAt:manifest.generatedAt,
    postgres:manifest.postgres,pgcrypto:manifest.pgcrypto,count:lines.length,
    sampleSha256:manifest.sha256,functionSha256:manifest.functionSha256 }
}

// Each valid-size mutant violates exactly one content or layout invariant.
// No selectable fixture, test role or seed is introduced by the migration.
const failures = [
  ['unavailable','55000', "RAISE EXCEPTION 'fixture-only diagnostic' USING DETAIL='fixture-only detail';"],
  ['null-deck','2202E','RETURN NULL;'],
  ['null-trump','22023','cards[10]:=NULL; RETURN cards;'],
  ['duplicate','22023','cards[40]:=cards[1]; RETURN cards;'],
  ['unknown-suit','22023',"cards[11]:='stars-2'; RETURN cards;"],
  ['unknown-rank','22023',"cards[23]:='clubs-8'; RETURN cards;"],
  ['case-change','22023','cards[7]:=upper(cards[7]); RETURN cards;'],
  ['empty','2202E','RETURN ARRAY[]::text[];'],
  ['short','2202E','RETURN cards[1:39];'],
  ['long','2202E','RETURN array_append(cards,cards[1]);'],
  ['zero-based','2202E',"RETURN ('[0:39]=' || cards::text)::text[];"],
  ['matrix','2202E','RETURN ARRAY[cards[1:10],cards[11:20],cards[21:30],cards[31:40]];'],
]

async function run(sql) {
  const sample = previousSample()
  const started = performance.now()
  const engine = async () => {
    const [row] = await sql`select version() as postgres, extversion as pgcrypto,
      pg_get_functiondef('private.secure_sueca_deck()'::regprocedure) as generator,
      pg_get_functiondef('public.deal_cards_for_game(uuid)'::regprocedure) as dealer
      from pg_extension where extname='pgcrypto' and extnamespace='extensions'::regnamespace`
    assert(row && row.generator.includes('extensions.gen_random_bytes'))
    return { postgres:row.postgres,pgcrypto:row.pgcrypto,
      functionSha256:hash(row.generator),dealerSha256:hash(row.dealer) }
  }
  const original = await engine()
  assert.equal(original.functionSha256,sample.functionSha256,'raw pg_get_functiondef differs from previous sample')
  assert.equal(original.pgcrypto,sample.pgcrypto)
  const access = async db => db`select proname, proowner, proacl::text, prosecdef, proconfig,
    has_function_privilege('anon',oid,'EXECUTE') as anon,
    has_function_privilege('authenticated',oid,'EXECUTE') as member
    from pg_proc where oid in ('private.secure_sueca_deck()'::regprocedure,
    'public.deal_cards_for_game(uuid)'::regprocedure) order by proname`
  const initialAccess = await access(sql)
  assert.equal(initialAccess.length,2)
  assert(initialAccess.every(row=>!row.anon && !row.member))
  const source = fs.readFileSync(path.join(root,'supabase/migrations',migration),'utf8')
  // Verify replacement also preserves an explicit backend-only grant.
  const rollback = new Error('rollback temporary privilege probe')
  await assert.rejects(sql.begin(async tx => {
    await tx`grant execute on function public.deal_cards_for_game(uuid) to service_role`
    const before = await access(tx)
    await tx.unsafe(source.replace(/^BEGIN;\s*/,'').replace(/COMMIT;\s*$/,'')).simple()
    assert.deepEqual(await access(tx),before)
    throw rollback
  }), e=>e===rollback)
  assert.deepEqual(await access(sql),initialAccess)

  const users = Array.from({length:5},()=>randomUUID())
  const [host,,,fourth,observer] = users
  const authenticate = async (tx,id) => {
    await tx`set local role authenticated`
    await tx`select set_config('request.jwt.claim.sub',${id},true),
      set_config('request.jwt.claim.role','authenticated',true)`
  }
  const asUser = (id,fn) => sql.begin(async tx => {
    await authenticate(tx,id)
    return fn(tx)
  })
  for (const [i,id] of users.entries()) {
    await sql`insert into auth.users values (${id},${'synthetic-'+i+'@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Synthetic '+i}::text),now())`
    await asUser(id,tx=>tx`select public.confirm_demo_eligibility('MZ',true)`)
  }
  const [{created}] = await asUser(host,tx=>tx`select public.process_create_game(${host},10) created`)
  assert(created.success)
  const game = created.game_id
  await assert.rejects(asUser(host,tx=>tx`select public.deal_cards_for_game(${game})`),e=>e.code==='42501')
  await assert.rejects(asUser(host,tx=>tx`select private.secure_sueca_deck()`),e=>e.code==='42501')
  const admit = (tx,id) => tx`select public.process_join_game(${id},${game},null) as result`
  const join = id => asUser(id,tx=>admit(tx,id))
  for (const id of users.slice(1,3)) assert((await join(id))[0].result.success)
  const view = id => asUser(id,async tx => {
    const [{state}] = await tx`select public.get_table_state(${game}) state`
    return state
  })
  const visible = id => asUser(id, tx=>tx`select user_id,hand from public.game_players where game_id=${game}`)
  const ledger = async () => {
    const [row] = await sql`select
      (select count(*)::int from game_players where game_id=${game}) seats,
      (select balance::int from wallets where user_id=${fourth}) as fourth_balance,
      (select count(*)::int from transactions where type='bet' and reference_id=${game}) debits,
      (select count(*)::int from transactions t join wallets w on w.id=t.wallet_id
        where t.type='bet' and t.reference_id=${game} and w.user_id=${fourth}) fourth_debits`
    return row
  }
  const snapshot = async () => {
    const records={}
    for (const name of ['games','game_players','game_moves','wallets','transactions','audit_logs',
      'game_receipts','private.game_effects','private.commission_effects','house_revenue']) {
      records[name]=await sql`select to_jsonb(t) row from ${sql(name)} t order by 1`
    }
    return JSON.stringify(records)
  }
  const waiting = await ledger()
  assert.deepEqual(waiting,{seats:3,fourth_balance:100,debits:3,fourth_debits:0})
  const baseline = await snapshot()
  // nextval survives rollback, so a hidden redraw or a premature hand write
  // would be visible to the test even though all player records rolled back.
  await sql.unsafe(`
    CREATE SEQUENCE private.fixture_draws;
    CREATE SEQUENCE private.fixture_hands;
    CREATE FUNCTION private.fixture_write() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM nextval('private.fixture_hands'); RETURN NEW; END $$;
    CREATE TRIGGER fixture_watch_deal BEFORE UPDATE OF hand ON public.game_players
      FOR EACH ROW EXECUTE FUNCTION private.fixture_write();
  `).simple()
  const counters = async () => (await sql`select
    (select case when is_called then last_value else 0 end from private.fixture_draws)::int draws,
    (select case when is_called then last_value else 0 end from private.fixture_hands)::int writes`)[0]
  const cases=[]
  for(const [name,code,body] of failures) {
    await assert.rejects(sql.begin(async tx => {
      // The stub is installed inside the very transaction expected to fail.
      // Its definition disappears on rollback, before any independent reads.
      await tx.unsafe(`CREATE OR REPLACE FUNCTION private.secure_sueca_deck() RETURNS text[]
        LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $fixture$
        DECLARE cards text[]:=ARRAY[${faces.map(card=>"'"+card+"'").join(',')}];
        BEGIN PERFORM nextval('private.fixture_draws'); ${body} END $fixture$`)
      await authenticate(tx,fourth)
      await admit(tx,fourth)
    }),error=>{
      assert.equal(error.code,code,name)
      assert.match(error.message,/^(Distribuição indisponível|Baralho inválido)\. A entrada foi cancelada\.$/)
      assert.doesNotMatch([error.message,error.detail,error.hint].join(' '),/fixture-only|hearts-|spades-|clubs-|diamonds-/)
      return true
    })
    assert.deepEqual(await counters(),{draws:cases.length+1,writes:0})
    assert(await snapshot()===baseline,'persistent records changed after '+name)
    assert.deepEqual(await ledger(),waiting)
    assert.deepEqual(await engine(),original)
    for (const id of users) {
      const state=await view(id)
      assert.equal(state.game.status,'waiting')
      assert.equal(state.game.trump_card,null)
      assert.equal(state.game.trump_suit,null)
      assert.equal(state.players.length,3)
      assert(state.players.every(player=>!player.hand.length && player.card_count===0))
      const rows=await visible(id)
      assert(rows.every(player=>!player.hand.length))
    }
    cases.push({name,sqlstate:code,draws:1,handWrites:0,unchanged:true,checkedViews:users.length,
      visibleCards:0,visibleTrump:false,fourthDebits:0})
  }

  // Restore normal operation solely by letting the real transaction retry.
  const [{result}] = await join(fourth)
  assert(result.success && result.game_started && result.dealt)
  const after = await ledger()
  assert.deepEqual(after,{seats:4,fourth_balance:90,debits:4,fourth_debits:1})
  const dealt = await snapshot()
  const [{result:retry}] = await join(fourth)
  assert(retry.success && retry.already_joined)
  assert(await snapshot()===dealt,'repeated admission changed the deal or ledger')
  assert.deepEqual(await counters(),{draws:failures.length,writes:4})
  const hands = await sql`select user_id,position,hand from game_players where game_id=${game} order by position`
  checkFaces(hands.flatMap(p=>p.hand))
  for(const player of hands) {
    assert.equal(player.hand.length,10)
    const state=await view(player.user_id)
    assert.equal(state.game.status,'playing')
    assert.equal(state.game.current_turn,1)
    assert.equal(state.game.current_trick,1)
    assert.equal(state.game.trump_card,hands[0].hand[9])
    assert.equal(state.game.trump_suit,hands[0].hand[9].split('-')[0])
    assert.equal(state.players.length,4)
    for(const seat of state.players) {
      assert.equal(seat.card_count,10)
      assert.deepEqual(seat.hand,seat.user_id===player.user_id ? player.hand : [])
    }
    const rows=await visible(player.user_id)
    assert.equal(rows.length,1)
    assert.equal(rows[0].user_id,player.user_id)
  }
  await assert.rejects(view(observer),e=>e.code==='42501')
  assert.equal((await visible(observer)).length,0)
  assert.deepEqual(await access(sql),initialAccess)
  assert.deepEqual(await engine(),original)
  return {
    measuredAt:new Date().toISOString(),target:'isolated-local-postgresql',elapsedMs:Math.round(performance.now()-started),
    scope:'functional failure handling, synthetic accounts, test credits only',
    ...original,migration,migrationSha256:hash(source),testSha256:hash(fs.readFileSync(__filename)),sample,
    generatorMatches:true,permissionsPreserved:true,clientExecutionDenied:true,
    before:waiting,cases,after,recovery:{
      playing:true,handWrites:4,hands:4,cardsPerHand:10,uniqueFaces:40,tenthCardIsTrump:true,
      openingPosition:1,privateViews:4,outsiderBlocked:true,repeatJoinUnchanged:true,
    },
  }
}

async function main() {
  assert(process.argv.length===2 || (process.argv.length===3 && process.argv[2]==='--write'))
  const result = await withIsolatedPostgres(run,{max:2})
  const json = JSON.stringify(result,null,2)+'\n'
  if (process.argv[2]==='--write') {
    fs.mkdirSync(path.dirname(report),{recursive:true})
    fs.writeFileSync(report,json,{flag:'wx'})
  }
  process.stdout.write(json)
}
main().catch(error=>{console.error('FAIL',error.code,error.message);process.exitCode=1})
