// Native, loopback-only random_table burst. No hosted database or user data.
const assert = require('node:assert/strict');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');
// Local default: 20 hosts + 120 candidates. Historical run: 100 300 16.
assert(process.argv.length <= 5, 'Usage: random-capacity.cjs [tables] [candidates] [connections]');
const tables = Number(process.argv[2] ?? 20);
const candidates = Number(process.argv[3] ?? 120);
const connections = Number(process.argv[4] ?? 6);
assert(Number.isInteger(tables) && tables >= 1 && tables <= 1000, 'Expected 1..1000 tables');
assert(Number.isInteger(candidates) && candidates >= 2 && candidates <= 2000, 'Expected 2..2000 candidates');
assert(Number.isInteger(connections) && connections >= 1 && connections <= Math.min(80, candidates),
  'Expected 1..80 connections, at most one per candidate');
const round = value => Number(value.toFixed(2));

async function batch(items, handler) {
  let index = 0;
  const output = [];
  const workers = Array.from({ length: connections }, async () => {
    while (index < items.length) {
      const i = index++;
      output[i] = await handler(items[i], i);
    }
  });
  const result = await Promise.allSettled(workers);
  const failed = result.find(r => r.status === 'rejected');
  if (failed) throw failed.reason;
  return output;
}

async function test(sql) {
  const sessions = new Set();
  const times = { offer: [], decline: [], acceptIncludingRetries: [] };
  async function request(user, query, operation) {
    const start = performance.now();
    const [row] = await sql.begin(async tx => {
      await tx`SET LOCAL ROLE authenticated`;
      const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid,
        set_config('request.jwt.claim.sub',${user},true),
        set_config('request.jwt.claim.role','authenticated',true)`;
      if (operation) sessions.add(pid);
      return query(tx);
    });
    if (operation) times[operation].push(performance.now() - start);
    return row.result;
  }
  const [{ version }] = await sql`SELECT version()`;
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'fixture-'||n||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Fixture-'||n),now()
    FROM generate_series(1,${tables + candidates}::integer) n RETURNING id`;
  await batch(users, u => request(u.id, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true)`));
  await batch(users.slice(0, tables), async u => {
    const result = await request(u.id, tx => tx`SELECT public.process_create_game(${u.id},10) AS result`);
    assert(result.success);
  });
  await sql`ANALYZE`;
  const start = performance.now();
  const offers = await batch(users.slice(tables), async ({ id }, i) => {
    const offer = await request(id, tx => tx`SELECT public.random_table() AS result`, 'offer');
    assert.equal(offer.state, 'offered');
    assert.equal(offer.stake, 10);
    assert.equal(offer.occupied, 1);
    return { user: id, token: offer.id, host: offer.host, accept: i % 5 !== 0 };
  });
  const offerMs = performance.now() - start;
  assert.equal(new Set(offers.map(o => o.token)).size, candidates);
  const [{ debitsBefore }] = await sql`SELECT count(*)::int AS "debitsBefore" FROM transactions WHERE type='bet'`;
  assert.equal(debitsBefore, tables);

  // Group by proposed host so simultaneous accepts contend for the same seats.
  // Every affirmative answer is submitted twice through separate transactions.
  const tasks = offers.sort((a,b) => a.host.localeCompare(b.host)).flatMap(o => o.accept ? [o,o] : [o]);
  const decisionStart = performance.now();
  const replies = await batch(tasks, o => request(o.user,
    tx => tx`SELECT public.random_table(${o.token},${o.accept}) AS result`,
    o.accept ? 'acceptIncludingRetries' : 'decline'));
  const decisionMs = performance.now() - decisionStart;
  const counts = { accepted: 0, declined: 0, unavailable: 0 };
  const expected = new Map(users.slice(0,tables).map(u => [u.id,90]));
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i], result = replies[i];
    if (task.accept) {
      assert.deepEqual(replies[++i], result);
      assert(['accepted','unavailable'].includes(result.state));
    } else assert.equal(result.state, 'declined');
    counts[result.state]++;
    expected.set(task.user, result.state === 'accepted' ? 90 : 100);
  }
  // Each host already occupies one seat. The number of valid acceptances
  // depends on the draw, even when total free seats exceed total requests.
  const demand = new Map();
  for (const offer of offers) {
    if (offer.accept) demand.set(offer.host, (demand.get(offer.host) ?? 0) + 1);
  }
  const capacity = [...demand.values()].reduce((sum, n) => sum + Math.min(n, 3), 0);
  assert.equal(counts.declined, Math.ceil(candidates / 5));
  assert.equal(counts.accepted, capacity);
  assert.equal(counts.unavailable, candidates - counts.declined - capacity);

  const balances = await sql`SELECT user_id,balance FROM wallets`;
  assert.equal(balances.length, expected.size);
  for (const w of balances) assert.equal(Number(w.balance), expected.get(w.user_id));
  const [audit] = await sql`SELECT
    (SELECT count(*)::int FROM private.table_offers) AS offers,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_random_table_offer') AS offered,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_random_table_decision') AS decisions,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_seat_taken') AS seat_events,
    (SELECT count(*)::int FROM game_players) AS seats,
    (SELECT count(*)::int FROM transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM games WHERE status='playing') AS started,
    (SELECT count(*)::int FROM private.table_offers o
      WHERE decision IS NULL OR decided_at IS NULL
      OR (SELECT count(*) FROM audit_logs a WHERE a.action='demo_random_table_offer'
        AND a.user_id=o.user_id AND a.entity_id=o.game_id AND a.details->>'offer'=o.id::text)<>1
      OR (SELECT count(*) FROM audit_logs a WHERE a.action='demo_random_table_decision'
        AND a.user_id=o.user_id AND a.entity_id=o.game_id AND a.details->>'offer'=o.id::text
        AND a.details->>'decision'=o.decision)<>1
      OR (o.decision='accepted') <> EXISTS(SELECT 1 FROM game_players p
        WHERE p.user_id=o.user_id AND p.game_id=o.game_id)) AS inconsistent_offers,
    (SELECT count(*)::int FROM game_players p WHERE
      (SELECT count(*) FROM audit_logs a WHERE a.action='demo_seat_taken'
        AND a.user_id=p.user_id AND a.entity_id=p.game_id)<>1
      OR (SELECT count(*) FROM transactions t JOIN wallets w ON w.id=t.wallet_id
        WHERE t.type='bet' AND t.reference_id=p.game_id AND w.user_id=p.user_id AND t.amount=-10)<>1
    ) AS inconsistent_seats`;
  for (const key of ['offers','offered','decisions']) assert.equal(audit[key], candidates);
  for (const key of ['seat_events','seats','debits']) assert.equal(audit[key], tables + counts.accepted);
  assert.equal(audit.inconsistent_offers, 0);
  assert.equal(audit.inconsistent_seats, 0);
  assert.equal(sessions.size, connections);
  const operationMs = {};
  for (const [name, values] of Object.entries(times)) {
    values.sort((a,b) => a - b);
    const p = n => round(values[Math.ceil(values.length * n / 100) - 1]);
    operationMs[name] = { n: values.length, p50: p(50), p95: p(95), p99: p(99), max: p(100) };
  }
  console.log(JSON.stringify({ measuredAt: new Date().toISOString(), version, node: process.version,
    target: 'isolated-local-postgresql', accounts: tables + candidates,
    tables, candidates, connections, observedSessions: sessions.size, calls: offers.length + tasks.length,
    duplicateAccepts: tasks.length - offers.length, counts, audit, walletsChecked: balances.length,
    offerBurstMs: round(offerMs), decisionBurstMs: round(decisionMs), operationMs,
  }, null, 2));
}
withIsolatedPostgres(test, { max: connections }).catch(error => {
  console.error('FAIL', error.stack, error.where ?? '');
  process.exitCode = 1;
});
