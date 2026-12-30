// Run: node tests/local-restore.cjs  (PostgreSQL 17 bin on PATH or set PG_BIN).
// Uses initdb and pg_ctl through withIsolatedPostgres. PostgreSQL COPY TO STDOUT
// and COPY FROM STDIN transfer selected tables between fresh clusters in memory.
// Data-only exercise. Schema, roles and grants are rebuilt by the test migrations.
// No pg_dump, pg_restore, managed backup, PITR, Supabase session or object storage.
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');

const tables = [
  'auth.users', 'public.profiles', 'public.profile_cards', 'private.welcome_credits',
  'private.participation_controls', 'public.wallets', 'public.user_metrics', 'public.user_vip',
  'public.games', 'public.game_players', 'public.game_moves', 'public.transactions', 'public.audit_logs',
];
const users = Array.from({ length: 4 }, (_, n) => '10000000-0000-0000-0000-00000000000' + (n + 1));
const archive = new Map();
const now = () => performance.now();
const elapsed = start => Number((now() - start).toFixed(2));
let stage = 'source setup';

async function actor(sql, id, callback) {
  return sql.begin(async tx => {
    await tx`SET LOCAL ROLE authenticated`;
    await tx`SELECT set_config('request.jwt.claim.sub',${id},true),
      set_config('request.jwt.claim.role','authenticated',true)`;
    return callback(tx);
  });
}

async function startGame(sql) {
  let game;
  for (const [i, id] of users.entries()) {
    await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at) VALUES
      (${id},${'synthetic-' + i + '@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Synthetic Player ' + i}::text),now())`;
    await actor(sql, id, async tx => {
      await tx`SELECT public.confirm_demo_eligibility('MZ',true)`;
      const [{ result }] = i === 0
        ? await tx`SELECT public.process_create_game(${id},10) AS result`
        : await tx`SELECT public.process_join_game(${id},${game},NULL) AS result`;
      assert(result.success);
      game = result.game_id;
    });
  }
  return game;
}

async function play(sql, game) {
  const [{ player }] = await sql`SELECT gp.user_id AS player FROM games g JOIN game_players gp
    ON gp.game_id=g.id AND gp.position=g.current_turn WHERE g.id=${game} AND g.status='playing'`;
  return actor(sql, player, async tx => {
    const [{ state }] = await tx`SELECT public.get_table_state(${game}) AS state`;
    const lead = state.game.current_trick_cards[0]?.card.split('-')[0];
    const hand = state.players.find(p => p.user_id === player).hand;
    const card = hand.find(c => c.split('-')[0] === lead) ?? hand[0];
    const [{ result }] = await tx`SELECT public.process_play_card(${game},${card},${player},${state.game.turn_started_at}::text::timestamptz) AS result`;
    if (result.success) return false;
    // A cold restore may legitimately take longer than the original deadline.
    // Never reset the turn clock to make a restored play succeed.
    assert.match(result.error, /Tempo esgotado/);
    const [{ automatic }] = await tx`SELECT public.process_turn_timeout(${game}) AS automatic`;
    assert(automatic.success);
    return true;
  });
}

async function views(sql, game) {
  const snapshots = [];
  for (const id of users) {
    await actor(sql, id, async tx => {
      const [{ state }] = await tx`SELECT public.get_table_state(${game}) #- '{game,server_now}' AS state`;
      const wallets = await tx`SELECT balance FROM public.wallets`;
      assert.equal(wallets.length, 1);
      assert.equal(Number(wallets[0].balance), 90);
      assert.equal(state.game.status, 'playing');
      assert.equal(state.game.current_trick_cards.length, 2);
      assert.equal(state.game.previous_trick_cards.length, 4);
      assert.equal(state.players.length, 4);
      for (const p of state.players) assert.equal(p.hand.length, p.user_id === id ? p.card_count : 0);
      snapshots.push({ balance: wallets[0].balance, state });
    });
  }
  const hands = snapshots.flatMap(({ state }, i) => state.players.find(p => p.user_id === users[i]).hand);
  assert.equal(hands.length, 34);
  assert.equal(new Set(hands).size, 34);
  return snapshots;
}

async function copyOut(tx, name) {
  const stream = await tx`COPY (SELECT * FROM ${tx(name)} ORDER BY 1)
    TO STDOUT WITH (FORMAT binary)`.readable();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function main() {
  const report = { target: 'isolated-local-postgresql', method: 'COPY binary in memory',
    scope: 'selected data only, schema and grants rebuilt by migrations', tables, interruptedAfterMoves: 6 };
  let before, game, exportedAt, sourceSystem;
  await withIsolatedPostgres(async sql => {
    const [{ version, system_id }] = await sql`SELECT version(), system_identifier::text AS system_id FROM pg_control_system()`;
    sourceSystem = system_id;
    report.version = version;
    stage = 'synthetic game';
    game = await startGame(sql);
    for (let i = 0; i < 6; i++) assert.equal(await play(sql, game), false);
    before = await views(sql, game);
    stage = 'consistent data export';
    const start = now();
    await sql.begin('isolation level repeatable read read only', async tx => {
      for (const name of tables) archive.set(name, await copyOut(tx, name));
    });
    report.exportMs = elapsed(start);
    report.archiveBytes = [...archive.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    exportedAt = now();
  }, { max: 1 });

  stage = 'cold destination setup';
  const start = now();
  await withIsolatedPostgres(async sql => {
    const [{ version, system_id }] = await sql`SELECT version(), system_identifier::text AS system_id FROM pg_control_system()`;
    assert.notEqual(sourceSystem, system_id);
    assert.equal(version, report.version);
    report.distinctClusters = true;
    report.destinationSetupMs = elapsed(start);
    stage = 'transactional import';
    const restoreStart = now();
    await sql.begin(async tx => {
      for (const [name, bytes] of archive) {
        const [{ empty }] = await tx`SELECT NOT EXISTS(SELECT FROM ${tx(name)}) AS empty`;
        assert(empty, 'Destination table must be empty: ' + name);
        // Keep internal foreign key checks. Skip user triggers during replay to
        // avoid issuing fresh welcome credits or duplicating audit events.
        await tx`ALTER TABLE ${tx(name)} DISABLE TRIGGER USER`;
        const output = await tx`COPY ${tx(name)} FROM STDIN WITH (FORMAT binary)`.writable();
        await pipeline(Readable.from([bytes]), output);
        await tx`ALTER TABLE ${tx(name)} ENABLE TRIGGER USER`;
      }
    });
    report.importMs = elapsed(restoreStart);
    stage = 'recovered data checks';
    const checkStart = now();
    for (const [name, bytes] of archive) assert(bytes.equals(await copyOut(sql, name)), 'Changed rows: ' + name);
    const after = await views(sql, game);
    assert.deepEqual(after, before);
    report.checkMs = elapsed(checkStart);
    report.exportCompleteToVerifiedRecoveryMs = elapsed(exportedAt);
    report.verified = { matchingTables: archive.size, matchingHands: 4, matchingWallets: 4,
      balancePerPlayer: 90, unplayedCards: 34, turnAndDeadlineMatched: true, hiddenOpponentHands: true };
    stage = 'resume and settle';
    let automaticMoves = 0;
    for (let i = 6; i < 40; i++) if (await play(sql, game)) automaticMoves++;
    const [final] = await sql`SELECT status,score_a+score_b AS points,
      (SELECT count(*)::int FROM public.game_moves) AS moves,
      (SELECT count(DISTINCT card)::int FROM public.game_moves) AS cards,
      (SELECT count(*)::int FROM private.game_effects) AS settlements,
      (SELECT count(*)::int FROM public.game_receipts) AS receipts,
      (SELECT count(*)::int FROM public.transactions WHERE type='bet') AS debits,
      (SELECT sum(balance) FROM public.wallets)+(SELECT coalesce(sum(amount),0) FROM public.house_revenue) AS credits
      FROM public.games WHERE id=${game}`;
    assert.equal(final.status, 'finished');
    assert.equal(final.points, 120);
    assert.equal(final.moves, 40);
    assert.equal(final.cards, 40);
    assert.equal(final.settlements, 1);
    assert.equal(final.receipts, 4);
    assert.equal(final.debits, 4);
    assert.equal(Number(final.credits), 400);
    report.resumed = { movesAfterRecovery: 34, automaticMoves, ...final };
  }, { max: 1 });
  return { measuredAt: new Date().toISOString(), ...report };
}

main().finally(() => {
  for (const bytes of archive.values()) bytes.fill(0);
  archive.clear();
}).then(report => console.log(JSON.stringify(report, null, 2))).catch(error => {
  console.error('FAIL local restore:', stage, error.code, error.message, error.where ?? '');
  process.exitCode = 1;
});
