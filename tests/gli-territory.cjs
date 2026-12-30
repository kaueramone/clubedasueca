// node tests/gli-territory.cjs — isolated experiment, not a product migration.
// The provider, session IDs, claims, accounts and country codes are synthetic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');
let stage = 'setup';

async function exercise(sql) {
  const [{ version }] = await sql`SELECT version()`;
  const setup = await sql.reserve();
  try {
    await setup.unsafe(fs.readFileSync(path.join(__dirname, 'fixtures/gli-territory.sql'), 'utf8')).simple();
  } finally { setup.release(); }
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'lab-'||n||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Lab'||n),now()
    FROM generate_series(1,5) n RETURNING id`;
  const ids = users.map(user => user.id);
  const call = (role, i, token, execute, pids) => sql.begin(async tx => {
    await tx`SET LOCAL ROLE ${tx(role)}`;
    // Even a claimed MZ and a submitted "verified" flag cannot supply evidence.
    const claims = JSON.stringify({ session_id: token, country: 'MZ', territory_verified: true });
    const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid,
      set_config('request.jwt.claim.sub',${ids[i] ?? ''},true),
      set_config('request.jwt.claim.role',${role},true),
      set_config('request.jwt.claims',${claims},true)`;
    pids?.push(pid);
    const [row] = await execute(tx);
    return row?.r;
  });
  const demo = (i, execute) => call('authenticated', i, null, execute);
  const issue = i => call('territory_issuer', null, null, tx => tx`SELECT territory_lab.rotate(${ids[i]}) r`);
  const service = (check, country) => call('territory_service', null, null,
    tx => tx`SELECT territory_lab.answer(${check},${country}) r`);
  const player = (i, token, execute, pids) => call('territory_player', i, token, execute, pids);
  const challenge = (i, token) => player(i, token, tx => tx`SELECT territory_lab.request_check() r`);
  const join = (i, token, game, pids) => player(i, token, tx => tx`SELECT territory_lab.admit(${game}) r`, pids);
  const create = async () => (await demo(0, tx => tx`SELECT public.process_create_game(${ids[0]},10) r`)).game_id;
  const cancel = async game => assert((await demo(0, tx => tx`SELECT public.process_cancel_game(${ids[0]},${game}) r`)).cancelled);
  const denied = request => assert.rejects(request, { code: '42501' });
  const financial = async () => {
    const state = {};
    for (const table of ['wallets', 'transactions', 'games', 'game_players']) {
      state[table] = await sql`SELECT to_jsonb(t) FROM ${sql(table)} AS t ORDER BY 1`;
    }
    return state;
  };
  async function waitForLock(gate, pids, blocker) {
    const end = performance.now() + 2500;
    while (performance.now() < end) {
      if (pids.length && (await gate`SELECT ${blocker}::int=ANY(pg_blocking_pids(${pids[0]})) AS waiting`)[0].waiting) return;
      await sleep(5);
    }
    throw new Error('Backend lock chain was not observed');
  }
  for (const i of ids.keys()) await demo(i, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true) r`);
  const game = await create();
  const before = await financial();
  const a = await issue(1), b = await issue(2), c = await issue(3);

  stage = 'principal separation and privacy';
  await denied(player(1, a, tx => tx`SELECT territory_lab.rotate(${ids[1]}) r`));
  await denied(player(1, a, tx => tx`SELECT public.process_join_game(${ids[1]},${game},NULL) r`));
  await denied(demo(1, tx => tx`SELECT territory_lab.request_check() r`));
  await denied(call('territory_service', null, null, tx => tx`SELECT territory_lab.admit(${game}) r`));
  for (const table of ['territory_lab.sessions', 'territory_lab.checks', 'territory_lab.decisions']) {
    for (const role of ['territory_player', 'territory_issuer', 'territory_service']) {
      await denied(call(role, 1, a, tx => tx`SELECT * FROM ${tx(table)}`));
      await denied(call(role, 1, a, tx => tx`DELETE FROM ${tx(table)}`));
    }
  }
  await denied(player(1, a, tx => tx`UPDATE territory_lab.checks SET outcome='MZ'`));
  assert.equal(await join(1, null, game), 'session');
  assert.equal(await join(1, a, game), 'missing');
  const first = await challenge(1, a);
  await denied(player(1, a, tx => tx`SELECT territory_lab.answer(${first},'MZ') r`));
  assert.equal(await join(1, a, game), 'pending');
  assert(await service(first, 'PT'));
  assert.equal(await join(1, a, game), 'outside');
  assert.equal(await service(first, 'MZ'), false);
  assert.equal(await join(1, a, game), 'outside');
  assert(await service(await challenge(1, a), null));
  assert.equal(await join(1, a, game), 'unavailable');
  const obsolete = await challenge(1, a);
  const fresh = await challenge(1, a);
  assert.equal(await service(obsolete, 'MZ'), false);
  assert.equal(await join(1, a, game), 'pending');
  const repeated = await Promise.all([service(fresh, 'MZ'), service(fresh, 'MZ')]);
  assert.equal(repeated.filter(Boolean).length, 1);
  await denied(challenge(2, a));
  assert.equal(await join(2, a, game), 'session');

  stage = 'session transfer';
  let displaced;
  const current = await call('territory_issuer', null, null, async gate => {
    const result = await gate`SELECT territory_lab.rotate(${ids[1]}) r,pg_backend_pid() AS pid`;
    const pids = [];
    displaced = Promise.allSettled([join(1, a, game, pids)]);
    await waitForLock(gate, pids, result[0].pid);
    return result;
  });
  assert.notEqual(current, a);
  assert.deepEqual(await displaced, [{ status: 'fulfilled', value: 'session' }]);
  await denied(challenge(1, a));
  assert.equal(await join(1, current, game), 'missing');
  const revoked = await challenge(1, current);
  const latest = await issue(1);
  assert.equal(await service(revoked, 'MZ'), false);
  assert.equal(await join(1, latest, game), 'missing');

  stage = 'expiry while blocked';
  const unanswered = await challenge(3, c);
  const left = await challenge(1, latest);
  const right = await challenge(2, b);
  assert(await service(left, 'MZ'));
  assert(await service(right, 'MZ'));
  let walletWait, gameWait, remainingMs;
  await sql.begin(async gate => {
    const [{ pid }] = await gate`SELECT pg_backend_pid() AS pid FROM wallets WHERE user_id=${ids[1]} FOR UPDATE`;
    const walletPids = [], gamePids = [];
    walletWait = Promise.allSettled([join(1, latest, game, walletPids)]);
    await waitForLock(gate, walletPids, pid);
    gameWait = Promise.allSettled([join(2, b, game, gamePids)]);
    await waitForLock(gate, gamePids, walletPids[0]);
    const [range] = await gate`SELECT
      extract(epoch FROM min(valid_until)-clock_timestamp())*1000 AS earliest,
      extract(epoch FROM max(valid_until)-clock_timestamp())*1000 AS latest
      FROM territory_lab.checks WHERE id IN (${left},${right})`;
    remainingMs = Math.floor(Number(range.earliest));
    assert(remainingMs > 0);
    await sleep(Math.ceil(Number(range.latest)) + 75);
    const [{ n }] = await gate`SELECT count(*)::int n FROM territory_lab.checks
      WHERE id IN (${left},${right}) AND valid_until<clock_timestamp()`;
    assert.equal(n, 2);
  });
  for (const outcome of [walletWait, gameWait]) assert.deepEqual(await outcome, [{ status: 'fulfilled', value: 'expired' }]);
  assert.equal(await service(unanswered, 'MZ'), false);
  assert.equal(await join(3, c, game), 'expired');
  assert.deepEqual(await financial(), before);

  stage = 'revalidation and refunds';
  assert(await service(await challenge(1, latest), 'MZ'));
  assert.equal(await join(1, latest, game), 'allowed');
  assert.equal(await join(1, latest, game), 'allowed'); // existing seat, no second debit
  await cancel(game);
  const next = await create();
  const beforeRefresh = await financial();
  const check = await challenge(1, latest);
  assert.equal(await join(1, latest, next), 'pending');
  assert(await service(check, null));
  assert.equal(await join(1, latest, next), 'unavailable');
  assert(await service(await challenge(1, latest), 'PT'));
  assert.equal(await join(1, latest, next), 'outside');
  assert.deepEqual(await financial(), beforeRefresh);
  assert(await service(await challenge(1, latest), 'MZ'));
  assert.equal(await join(1, latest, next), 'allowed');
  await cancel(next);

  stage = 'unchanged beta control';
  const control = await create();
  assert((await demo(4, tx => tx`SELECT public.process_join_game(${ids[4]},${control},NULL) r`)).success);
  await cancel(control);
  const counts = await sql`SELECT reason,count(*)::int n FROM territory_lab.decisions GROUP BY reason ORDER BY reason`;
  const decisions = Object.fromEntries(counts.map(row => [row.reason, row.n]));
  assert.deepEqual(decisions, { allowed: 3, expired: 3, missing: 3, outside: 3, pending: 3, session: 3, unavailable: 2 });
  const [audit] = await sql`SELECT
    (SELECT count(*)::int FROM territory_lab.decisions d LEFT JOIN territory_lab.checks c ON c.id=d.check_id
      LEFT JOIN territory_lab.sessions s ON s.id=c.session_id WHERE d.reason='allowed' AND
      (c.outcome IS DISTINCT FROM 'MZ' OR s.account IS DISTINCT FROM d.account OR d.decided_at<c.checked_at
      OR d.decided_at>=c.valid_until OR d.decided_at>=s.revoked_at)) AS invalid,
    (SELECT count(*)::int FROM transactions t JOIN wallets w ON w.id=t.wallet_id WHERE t.type='bet'
      AND w.user_id=${ids[1]} AND t.reference_id IN (${game},${next})) AS experimental_debits,
    (SELECT count(*)::int FROM transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM transactions WHERE type='refund') AS refunds,
    (SELECT count(*)::int FROM wallets WHERE balance=100) AS restored,
    (SELECT count(*)::int FROM games) AS open`;
  assert.deepEqual(audit, { invalid: 0, experimental_debits: 2, debits: 6, refunds: 6, restored: 5, open: 0 });
  return { measuredAt: new Date().toISOString(), target: 'disposable-native-postgresql', version,
    syntheticAccounts: ids.length, syntheticProvider: true, exactLocationCollected: false,
    betaControlAdmittedWithoutFixture: true, experimentOnly: true, challengeAndGrantLifetimeMs: 4000,
    deadlines: { bothBlockedBeforeExpiryMs: remainingMs, walletExpired: true, tableExpired: true,
      unansweredExpired: true, lateReplyRejected: true },
    session: { concurrentTransferRejectedOldAttempt: true, crossAccountRejected: true,
      oldReplyRejected: true, supersededCheckRejected: true, acceptedOfTwoServiceReplies: 1 },
    privacy: { rawTableAccessDenied: true, selfAttestationDenied: true, declaredCountryInsufficient: true },
    previousPermissionDiscardedOnRecheck: true, rejectedAttemptsChangedFinancialState: false,
    decisions, audit };
}
withIsolatedPostgres(exercise, { max: 5 }).then(report => {
  console.log(JSON.stringify(report, null, 2));
}).catch(error => {
  console.error('FAIL gli-territory:', stage, error.code, error.message);
  process.exitCode = 1;
});
