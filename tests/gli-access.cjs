// node tests/gli-access.cjs — isolated PostgreSQL lock ordering and account
// controls, plus an independent in-memory PGlite document compatibility check.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');
let stage = 'provisioning';

async function exercise(sql) {
  const [{ version }] = await sql`SELECT version()`;
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'access-'||i||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Access'||i),now()
    FROM generate_series(1,12) i RETURNING id`;
  const ids = users.map(u => u.id);
  const actor = (i, request, pids) => sql.begin(async tx => {
    await tx`SET LOCAL ROLE authenticated`;
    const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid,
      set_config('request.jwt.claim.sub',${ids[i]},true),set_config('request.jwt.claim.role','authenticated',true)`;
    pids?.push(pid);
    const [row] = await request(tx);
    return row?.r;
  });
  const confirm = i => actor(i, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true) r`);
  const create = (i, pids) => actor(i, tx => tx`SELECT public.process_create_game(${ids[i]},10) r`, pids);
  const join = (i, game, pids) => actor(i, tx => tx`SELECT public.process_join_game(${ids[i]},${game},NULL) r`, pids);
  const leave = (i, game) => actor(i, tx => tx`SELECT public.process_leave_game(${ids[i]},${game}) r`);
  const cancel = (i, game) => actor(i, tx => tx`SELECT public.process_cancel_game(${ids[i]},${game}) r`);
  const deposit = i => actor(i, tx => tx`SELECT public.process_deposit(${ids[i]},50) r`);
  const suggest = i => actor(i, tx => tx`SELECT public.random_table() r`);
  const answer = (i, id, accept = true, pids) =>
    actor(i, tx => tx`SELECT public.random_table(${id},${accept}) r`, pids);
  const invite = (host, i, game) =>
    actor(host, tx => tx`SELECT public.send_table_invite(${game},${ids[i]},'B') r`);
  const respond = (i, id, accept = true, pids) =>
    actor(i, tx => tx`SELECT public.respond_table_invite(${id},${accept}) r`, pids);
  const exclude = (i, days) => actor(i, tx => tx`SELECT public.self_exclude_demo(${days}) r`);
  const balance = async i => Number((await sql`SELECT balance FROM wallets WHERE user_id=${ids[i]}`)[0].balance);
  async function snapshot() {
    const data = {};
    for (const table of ['wallets', 'transactions', 'games', 'game_players', 'table_invites', 'private.table_offers']) {
      data[table] = await sql`SELECT to_jsonb(t) FROM ${sql(table)} AS t ORDER BY 1`;
    }
    return data;
  }
  const ineligible = { code: '42501' };
  const paused = { code: 'P0001', message: /Créditos de teste indisponíveis/ };
  async function denyAll(i, game, invitation, proposal, expected) {
    const initial = await snapshot();
    const attempts = [() => create(i), () => join(i, game), () => respond(i, invitation),
      () => suggest(i), () => answer(i, proposal), () => deposit(i)];
    for (const request of attempts) await assert.rejects(request(), expected);
    assert.deepEqual(await snapshot(), initial);
    return attempts.length;
  }
  async function waitForLock(gate, pids, count, blocker) {
    const limit = performance.now() + 5000;
    while (performance.now() < limit) {
      if (new Set(pids).size === count) {
        const [{ n }] = await gate`SELECT count(*)::int AS n FROM unnest(${pids}::int[]) AS t(pid)
          WHERE CASE WHEN ${blocker ?? null}::int IS NULL THEN cardinality(pg_blocking_pids(pid))>0
          ELSE ${blocker ?? null}::int=ANY(pg_blocking_pids(pid)) END`;
        if (n === count) return;
      }
      await sleep(10);
    }
    throw new Error('Expected PostgreSQL blocking chain was not observed');
  }
  for (const i of ids.keys()) await confirm(i);
  for (const [a, b] of [[0, 2], [0, 3], [5, 6], [5, 7], [5, 8], [5, 9]]) {
    await sql`INSERT INTO friendships(user1_id,user2_id,sender_id,status)
      VALUES(least(${ids[a]}::uuid,${ids[b]}::uuid),greatest(${ids[a]}::uuid,${ids[b]}::uuid),${ids[a]},'accepted')`;
  }
  await assert.rejects(actor(0, tx => tx`UPDATE private.app_config SET mode='paused'`), ineligible);
  const table = (await create(0)).game_id;
  const invitation = (await invite(0, 2, table)).id;
  const proposal = (await suggest(2)).id;
  const replacement = (await suggest(3)).id;
  const standby = (await create(4)).game_id;
  assert(table && invitation && proposal && replacement && standby);

  stage = 'admission first';
  let admission, suspension, incoming;
  const admissionPids = [], suspensionPids = [];
  await sql.begin(async gate => {
    const [{ pid }] = await gate`SELECT pg_backend_pid() AS pid FROM games WHERE id=${table} FOR UPDATE`;
    admission = Promise.allSettled([join(1, table, admissionPids)]);
    await waitForLock(gate, admissionPids, 1, pid);
    // Independent authorised operations need compatible shared locks.
    assert.equal((await suggest(3)).id, replacement);
    suspension = Promise.allSettled([sql.begin(async tx => {
      const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid`;
      suspensionPids.push(pid);
      await tx`UPDATE private.app_config SET mode='paused' WHERE singleton`;
    })]);
    await waitForLock(gate, suspensionPids, 1, admissionPids[0]);
  });
  assert((await admission)[0].value?.success);
  assert.equal((await suspension)[0].status, 'fulfilled');
  assert.equal((await sql`SELECT mode FROM private.app_config`)[0].mode, 'paused');
  assert.equal(await balance(1), 90);
  const blockedDuringPause = await denyAll(2, table, invitation, proposal, paused);
  await assert.rejects(invite(0, 3, table), paused);
  assert((await leave(1, table)).success);
  assert((await cancel(4, standby)).cancelled);
  for (const i of [1, 4]) assert.equal(await balance(i), 100);

  stage = 'pause first';
  await sql`UPDATE private.app_config SET mode='beta'`;
  const prePause = await snapshot();
  await sql.begin(async gate => {
    const [{ pid }] = await gate`UPDATE private.app_config SET mode='paused' RETURNING pg_backend_pid() pid`;
    const pids = [];
    incoming = Promise.allSettled([join(1, table, pids), respond(2, invitation, true, pids),
      answer(3, replacement, true, pids), create(4, pids)]);
    await waitForLock(gate, pids, 4);
    assert(!pids.includes(pid));
  });
  for (const result of await incoming) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.code, paused.code);
    assert.match(result.reason.message, paused.message);
  }
  assert.deepEqual(await snapshot(), prePause);
  await sql`UPDATE private.app_config SET mode='beta'`;
  assert.equal((await respond(2, invitation)).state, 'accepted');
  assert.equal((await answer(2, proposal, false)).state, 'declined');
  assert.equal((await answer(3, replacement)).state, 'accepted');
  for (const i of [0, 2, 3]) assert.equal(await balance(i), 90);
  assert((await cancel(0, table)).cancelled);
  for (const i of [0, 2, 3]) assert.equal(await balance(i), 100);

  stage = 'concurrent self-exclusion';
  const waiting = (await create(5)).game_id;
  const issued = (await invite(5, 6, waiting)).id;
  const offer = (await suggest(6)).id;
  const before = await snapshot();
  let contenders;
  const until = await actor(6, async gate => {
    const result = await gate`SELECT public.self_exclude_demo(7) r`;
    const pids = [];
    contenders = Promise.allSettled([join(6, waiting, pids), respond(6, issued, true, pids),
      answer(6, offer, true, pids)]);
    await waitForLock(gate, pids, 3);
    return result;
  });
  for (const result of await contenders) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.code, '42501');
  }
  assert.deepEqual(await snapshot(), before);
  await confirm(6);
  assert.equal((await exclude(6, 1)).getTime(), until.getTime());
  const excluded = await denyAll(6, waiting, issued, offer, ineligible);
  assert.equal((await respond(6, issued, false)).state, 'declined');
  assert.equal((await answer(6, offer, false)).state, 'declined');

  stage = 'terms, age and banned account';
  const restrictions = {};
  for (const [i, reason] of [[7, 'oldTerms'], [8, 'underage'], [9, 'banned']]) {
    const invitation = (await invite(5, i, waiting)).id;
    const proposal = (await suggest(i)).id;
    // Simulate records that changed since the invitation and offer were issued.
    if (i === 7) await sql`UPDATE private.participation_controls SET terms_version='obsolete' WHERE user_id=${ids[i]}`;
    if (i === 8) await sql`UPDATE profiles SET birth_date=(current_date-interval '18 years')::date+1 WHERE id=${ids[i]}`;
    if (i === 9) await sql`UPDATE profiles SET is_banned=true WHERE id=${ids[i]}`;
    restrictions[reason] = await denyAll(i, waiting, invitation, proposal, ineligible);
    if (i !== 7) await assert.rejects(confirm(i), ineligible);
    assert.equal((await respond(i, invitation, false)).state, 'declined');
    assert.equal((await answer(i, proposal, false)).state, 'declined');
  }
  await confirm(7);
  const terms = await actor(7, tx => tx`SELECT public.get_participation_controls() r`);
  assert.equal(terms.terms_version, '2026-10-11');
  assert((await join(7, waiting)).success);
  await sql`UPDATE profiles SET birth_date=(current_date-interval '18 years')::date WHERE id=${ids[8]}`;
  await confirm(8);
  assert((await join(8, waiting)).success);
  stage = 'self-exclusion while operator admissions are paused';
  await sql`UPDATE private.app_config SET mode='paused'`;
  await exclude(7, 1);
  assert.equal(await balance(7), 100);
  assert.equal(await balance(8), 90);
  await assert.rejects(leave(7, waiting), { code: 'P0001', message: /Jogador não está/ });
  await exclude(5, 1);
  for (const i of [5, 7, 8]) assert.equal(await balance(i), 100);
  await assert.rejects(cancel(5, waiting), { code: 'P0001', message: /Jogo não encontrado/ });
  await sql`UPDATE private.app_config SET mode='beta'`;

  stage = 'wallet audit';
  const [ledger] = await sql`SELECT
    (SELECT count(*)::int FROM wallets WHERE balance=100) AS restored,
    (SELECT count(*)::int FROM transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM transactions WHERE type='refund') AS refunds,
    (SELECT count(*)::int FROM transactions WHERE type='deposit') AS deposits,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_table_cancelled') AS cancelled,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_self_exclusion') AS exclusions,
    (SELECT count(*)::int FROM games) AS open,
    (SELECT count(*)::int FROM (SELECT reference_id,wallet_id FROM transactions WHERE type IN ('bet','refund')
      GROUP BY reference_id,wallet_id HAVING sum(amount)<>0 OR count(*)<>2) t) AS unbalanced`;
  assert.deepEqual(ledger, { restored: 12, debits: 8, refunds: 8, deposits: 0, cancelled: 3, exclusions: 4, open: 0, unbalanced: 0 });
  return { version, syntheticAccounts: ids.length, platform: { pauseWaitedForAdmission: true,
    blockedDuringPause, inviteSendingBlocked: true, pauseFirstBlockedBackends: 4,
    withdrawalFromTableAndCancellation: true, resumedInvitationAndProposal: true },
    eligibility: { simultaneousSelfExclusionRejections: 3, shorterPauseAndReconfirmationPreserved: true,
      deniedCalls: { excluded, ...restrictions }, termsVersion: terms.terms_version,
      eighteenthBirthdayAdmitted: true, cancellationWhileExcludedAndPaused: true }, ledger };
}
(async () => {
  const primary = await withIsolatedPostgres(exercise, { max: 6 });
  stage = 'optional identity schema';
  const identity = await require('./gli-access-identity.cjs')();
  console.log(JSON.stringify({ measuredAt: new Date().toISOString(), target: 'disposable-local', primary, identity }, null, 2));
})().catch(error => {
  console.error('FAIL gli-access:', stage, error.code, error.message, error.where ?? '');
  process.exitCode = 1;
});
