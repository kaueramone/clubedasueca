// Local integration load test. See docs/multiplayer-capacidade.md for scope and setup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');

const size = (n, fallback, limit) => {
  const value = Number(n ?? fallback);
  assert(Number.isInteger(value) && value > 0 && value <= limit, `Expected 1..${limit}`);
  return value;
};
// Local default: 100 seated players, 20 waiting hosts and 20 lobby visitors.
// The historical 300-table run is opt-in: node tests/multiplayer-capacity.cjs 300 300 16
assert(process.argv.length <= 6, 'Usage: multiplayer-capacity.cjs [tables] [seekers] [connections] [waiting]');
const tables = size(process.argv[2], 25, 1000);
const seekers = size(process.argv[3], 20, 2000);
const connections = size(process.argv[4], 6, 80);
const waiting = size(process.argv[5], Math.max(20, Math.ceil(tables / 3)), 1000);
const playerCount = 4 * tables;
const stats = {};
const backends = new Set();
const waveMs = [];
const unexpectedErrors = [];
const round = n => Number(n.toFixed(2));
const durations = samples => {
  const times = samples.toSorted((a, b) => a - b);
  const p = percentile => round(times[Math.ceil(percentile * times.length / 100) - 1]);
  return { n: times.length, p50: p(50), p95: p(95), p99: p(99), max: p(100) };
};

// Use the same public projection and legal move picker as browser clients.
function loadGameModule(name) {
  const source = fs.readFileSync(path.join(__dirname, '../src/features/game', name + '.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const sandbox = { exports: {}, require: relative => loadGameModule(relative.replace('./', '')) };
  vm.runInNewContext(outputText, sandbox);
  return sandbox.exports;
}
const { isValidMove, getCardSuit } = loadGameModule('utils');
const { tableFromSnapshot } = loadGameModule('table-state');

async function batch(items, handler) {
  let index = 0;
  const results = [];
  const workers = Array.from({ length: Math.min(connections, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      results[i] = await handler(items[i], i);
    }
  });
  const completed = await Promise.allSettled(workers);
  const failure = completed.find(r => r.status === 'rejected');
  if (failure) throw failure.reason;
  return results;
}

async function test(sql) {
  // A transaction per RPC. Role and simulated Supabase JWT claims cannot leak
  // into the next request when a connection is reused from the pool.
  function request(actor, query) {
    return sql.begin(async tx => {
      if (actor) await tx`SET LOCAL ROLE authenticated`;
      else await tx`SET LOCAL ROLE service_role`;
      const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid,
        set_config('request.jwt.claim.sub',${actor ?? ''},true),
        set_config('request.jwt.claim.role',${actor ? 'authenticated' : 'service_role'},true)`;
      backends.add(pid);
      return query(tx);
    });
  }
  async function measured(name, actor, query) {
    const started = performance.now();
    try {
      const result = await request(actor, query);
      (stats[name] ??= []).push(performance.now() - started);
      return result;
    } catch (error) {
      unexpectedErrors.push({ name, code: error.code });
      throw error;
    }
  }

  const [server] = await sql`SELECT version(),current_setting('fsync') AS fsync,
    current_setting('synchronous_commit') AS synchronous_commit`;
  const count = playerCount + waiting + seekers;
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(), 'fixture-'||n||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Player-'||n||'-demo'),now()
    FROM generate_series(1,${count}::integer) n RETURNING id`;
  await batch(users, u => request(u.id, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true)`));

  const gamers = users.slice(0, playerCount);
  const hosts = users.slice(playerCount, playerCount + waiting);
  const browsing = users.slice(playerCount + waiting);
  const active = await batch([...gamers.filter((_, i) => i % 4 === 0), ...hosts], async u => {
    const [{ result }] = await measured('create', u.id,
      tx => tx`SELECT public.process_create_game(${u.id},10) AS result`);
    assert(result.success);
    return result.game_id;
  });
  const outsider = browsing[0].id;
  const browse = (search, offset) => tx =>
    tx`SELECT * FROM public.list_waiting_games(${search}, ${offset})`;
  // All 45 tables are still open before the joins. Test the lookahead here,
  // without inflating the waiting population solely to exercise pagination.
  const pageSize = 36;
  async function checkPages(expected) {
    const remaining = new Set(expected);
    const sizes = [];
    let lookahead;
    for (let offset = 0; remaining.size; offset += pageSize) {
      const rows = await request(outsider, browse('', offset));
      assert.equal(rows.length, Math.min(remaining.size, pageSize + 1));
      if (lookahead) assert.equal(rows[0].id, lookahead);
      lookahead = rows[pageSize]?.id;
      const visible = rows.slice(0, pageSize);
      for (const row of visible) assert(remaining.delete(row.id), 'unexpected or repeated table');
      sizes.push(visible.length);
    }
    assert.equal(lookahead, undefined);
    return sizes;
  }
  const beforeJoins = await checkPages(active);
  const waitingIds = new Set(active.splice(tables));
  const joins = active.flatMap((id, i) => gamers.slice(i * 4 + 1, i * 4 + 4)
    .map(u => ({ player: u.id, id })));
  const join = ({ player, id }) => tx =>
    tx`SELECT public.process_join_game(${player},${id},NULL) AS result`;
  joins.splice(1, 0, joins[0]); // Concurrent reconnect must not double debit.
  const joined = await batch(joins, async task => {
    const [{ result }] = await measured('join', task.player, join(task));
    assert(result.success);
    return result;
  });
  assert.equal(joined.filter(r => r.already_joined).length, 1);
  assert.equal(joined.filter(r => r.game_started && r.dealt).length, tables);
  await assert.rejects(request(outsider, join({ player: outsider, id: active[0] })), /Jogo já começou/);
  await assert.rejects(request(outsider,
    tx => tx`SELECT public.get_table_state(${active[0]})`), { code: '42501' });
  await assert.rejects(sql.begin(async tx => {
    await tx`SET LOCAL ROLE anon`;
    await tx`SELECT * FROM public.list_waiting_games()`;
  }), { code: '42501' });
  await sql`ANALYZE`;
  const directory = await sql`SELECT username FROM public.public_profiles WHERE id=${hosts[0].id}`;
  const findHost = directory[0].username.toUpperCase();
  const afterJoins = await checkPages(waitingIds);
  const first = await request(outsider, browse('', 0));
  assert.deepEqual(Object.keys(first[0]).sort(), ['game_players','host_id','id','profiles','stake']);
  assert.deepEqual(Object.keys(first[0].game_players[0]).sort(), ['position','profiles']);
  assert.deepEqual(Object.keys(first[0].profiles).sort(), ['avatar_url','username']);

  const states = new Map();
  async function sync() {
    await batch(gamers, async ({ id }, index) => {
      const game = active[Math.floor(index / 4)];
      const [{ snapshot }] = await measured('snapshot', id,
        tx => tx`SELECT public.get_table_state(${game}) AS snapshot`);
      const state = tableFromSnapshot(snapshot);
      assert.equal(state.id, game);
      assert.equal(state.game_players.length, 4);
      for (const seat of state.game_players) {
        assert.equal(seat.hand.length, seat.user_id === id ? seat.hand_count : 0);
      }
      states.set(id, state);
    });
  }
  function move(game, i) {
    const host = gamers[4 * i].id;
    const table = states.get(host);
    const player = table.game_players.find(p => p.position === table.current_turn).user_id;
    const state = states.get(player);
    const hand = state.game_players.find(p => p.user_id === player).hand;
    const lead = state.current_trick_cards[0]?.card;
    const card = hand.find(c => isValidMove(c, hand, lead ? getCardSuit(lead) : null));
    assert(card);
    return { player, query: tx => tx`SELECT public.process_play_card(${game},${card},${player},${state.turn_started_at}::text::timestamptz) AS result` };
  }
  await sync();
  const started = performance.now();
  // One burst per turn. Submit seeks and moves interleaved, then fetch all four
  // clients' authoritative projections before allowing the next turn to start.
  for (let turn = 0; turn < 40; turn++) {
    const wave = performance.now();
    const tasks = [];
    if (turn === 1) {
      // Only the clock is advanced. Actual automatic moves use the watchdog RPC.
      await sql`UPDATE public.games SET turn_started_at=now()-interval '31 seconds' WHERE status='playing'`;
      let advanced = 0;
      const workers = Math.min(4, connections);
      for (let i = 0; i < workers; i++) tasks.push(async () => {
        let more = true;
        while (more) {
          const [{ result }] = await measured('watchdog', null,
            tx => tx`SELECT public.process_expired_turns() AS result`);
          assert.equal(result.failed, 0);
          advanced += result.processed;
          more = result.more;
        }
      });
      await batch(tasks, run => run());
      assert.equal(advanced, tables);
      tasks.length = 0;
    }
    for (let i = 0; i < Math.max(tables, seekers); i++) {
      if (turn !== 1 && i < tables) tasks.push(async () => {
        const { player, query } = move(active[i], i);
        const [{ result }] = await measured('play', player, query);
        assert.equal(result.success, true, result.error);
        assert.equal(Boolean(result.game_over), turn === 39);
      });
      if (i < seekers) tasks.push(async () => {
        const search = (turn + i) % 2 ? findHost : '';
        const rows = await measured(search ? 'search' : 'lobby', browsing[i].id, browse(search, 0));
        assert.equal(rows.length, search ? 1 : Math.min(pageSize + 1, waiting));
        if (search) assert.equal(rows[0].host_id, hosts[0].id);
        assert(rows.every(r => waitingIds.has(r.id) && r.game_players.length === 1));
      });
    }
    await batch(tasks, run => run());
    await sync();
    waveMs.push(performance.now() - wave);
  }
  const elapsed = (performance.now() - started) / 1000;
  const [totals] = await sql`SELECT
    (SELECT count(*)::int FROM public.games WHERE status='finished' AND score_a+score_b=120) AS finished,
    (SELECT count(*)::int FROM public.games WHERE status='waiting') AS waiting,
    (SELECT count(*)::int FROM private.game_effects) AS settlements,
    (SELECT count(*)::int FROM public.game_receipts) AS receipts,
    (SELECT count(*)::int FROM public.transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM public.game_moves WHERE automatic) AS automatic,
    (SELECT count(*)::int FROM (SELECT game_id FROM public.game_moves GROUP BY game_id
      HAVING count(*)=40 AND count(DISTINCT card)=40) complete) AS complete_decks,
    (SELECT sum(balance) FROM public.wallets) + (SELECT coalesce(sum(amount),0) FROM public.house_revenue)
      + (SELECT sum(stake) FROM public.games WHERE status='waiting') AS balance`;
  assert.equal(totals.finished, tables);
  assert.equal(totals.complete_decks, tables);
  assert.equal(totals.waiting, waiting);
  assert.equal(totals.settlements, tables);
  assert.equal(totals.receipts, playerCount);
  assert.equal(totals.debits, playerCount + waiting);
  assert.equal(totals.automatic, tables);
  assert.equal(Number(totals.balance), count * 100);
  assert(backends.size >= Math.min(connections, 2));
  assert(backends.size <= connections);
  const calls = stats.play.length + stats.search.length + stats.lobby.length
    + stats.watchdog.length + stats.snapshot.length - playerCount;
  console.log(JSON.stringify({ measuredAt: new Date().toISOString(), server, node: process.version,
    target: 'isolated-local-postgresql', accounts: count,
    tables, playerCount, seekers, waiting, connections, observedSessions: backends.size,
    pagination: { beforeJoins, afterJoins },
    unexpectedErrors: unexpectedErrors.length, totals,
    mixedSeconds: round(elapsed), mixedCalls: calls, mixedCallsPerSecond: round(calls / elapsed),
    waveMs: durations(waveMs), operationMs: Object.fromEntries(
      Object.entries(stats).map(([name, durationsMs]) => [name, durations(durationsMs)])),
  }, null, 2));
}

withIsolatedPostgres(test, { max: connections }).catch(error => {
  console.error('FAIL', unexpectedErrors, error.stack, error.where ?? '');
  process.exitCode = 1;
});
