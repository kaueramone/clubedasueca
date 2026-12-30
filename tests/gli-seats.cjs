// node tests/gli-seats.cjs — disposable native PostgreSQL, including a real
// 60-second expiry. No Supabase connection, external identity or live credit.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');
const settlement = require('./gli-seats-settlement.cjs');
const round = value => Math.round(value * 100) / 100;
let stage = 'initialization';

async function exercise(sql) {
  const started = performance.now();
  const [{ version }] = await sql`SELECT version()`;
  const users = await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at)
    SELECT gen_random_uuid(),'seat-'||i||'@example.invalid',
      jsonb_build_object('birth_date','1990-01-01','full_name','Seat'||i),now()
    FROM generate_series(1,217) i RETURNING id`;
  const ids = users.map(user => user.id);
  const actor = (i, request, pids) => sql.begin(async tx => {
    await tx`SET LOCAL ROLE authenticated`;
    const [{ pid }] = await tx`SELECT pg_backend_pid() AS pid,
      set_config('request.jwt.claim.sub',${ids[i]},true),set_config('request.jwt.claim.role','authenticated',true)`;
    pids?.push(pid);
    const [row] = await request(tx);
    return row?.r;
  });
  const create = async (i, stake = 10) => {
    const result = await actor(i, tx => tx`SELECT public.process_create_game(${ids[i]},${stake}) r`);
    assert(result.success && result.game_id);
    return result.game_id;
  };
  const cancel = async (i, game) => {
    const result = await actor(i, tx => tx`SELECT public.process_cancel_game(${ids[i]},${game}) r`);
    assert(result.cancelled);
  };
  const join = async (i, game) => {
    const result = await actor(i, tx => tx`SELECT public.process_join_game(${ids[i]},${game},NULL) r`);
    assert(result.success);
  };
  const offer = (i, token = null, accept = null, pids) =>
    actor(i, tx => tx`SELECT public.random_table(${token},${accept}) r`, pids);
  const tick = () => sql.begin(async tx => {
    await tx`SET LOCAL ROLE service_role`;
    await tx`SELECT set_config('request.jwt.claim.role','service_role',true)`;
    const [{ r }] = await tx`SELECT public.process_expired_turns() r`;
    assert.equal(r.failed, 0);
    assert.equal(r.processed, 0);
    assert(Number.isInteger(r.expired_offers));
    return r.expired_offers;
  });
  // Observe each distinct backend actually blocked, not just concurrent JS.
  async function blocked(gate, pids, expected) {
    const until = performance.now() + 7000;
    while (performance.now() < until) {
      if (new Set(pids).size === expected) {
        const [{ n }] = await gate`SELECT count(*)::int n FROM unnest(${pids}::int[]) AS t(pid)
          WHERE cardinality(pg_blocking_pids(pid))>0`;
        if (n === expected) return;
      }
      await sleep(5);
    }
    throw new Error('Backend lock barrier not observed');
  }
  async function race(lock, tasks) {
    let outcomes;
    const pids = [];
    await sql.begin(async gate => {
      await lock(gate);
      outcomes = Promise.allSettled(tasks.map(task => task(pids)));
      await blocked(gate, pids, tasks.length);
    });
    return (await outcomes).map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
  }
  const lockProfile = i => tx => tx`SELECT FROM public.profiles WHERE id=${ids[i]} FOR UPDATE`;
  const denied = request => assert.rejects(request, { code: '42501' });
  const balance = async i => Number((await sql`SELECT balance FROM wallets WHERE user_id=${ids[i]}`)[0].balance);
  for (let i = 0; i < ids.length; i++) {
    if (i !== 9) await actor(i, tx => tx`SELECT public.confirm_demo_eligibility('MZ',true) r`);
  }

  stage = 'eligibility and cross-page selection';
  await denied(offer(9));
  await denied(actor(9, tx => tx`SELECT public.confirm_demo_eligibility('PT',true) r`));
  await denied(actor(9, tx => tx`SELECT public.confirm_demo_eligibility('MZ',false) r`));
  await denied(actor(0, tx => tx`SELECT * FROM private.table_offers`));
  await denied(actor(0, tx => tx`SELECT dashboard_internal.expire_table_offers() r`));
  await denied(actor(0, tx => tx`SELECT public.process_expired_turns() r`));
  await denied(sql.begin(async tx => {
    await tx`SET LOCAL ROLE anon`;
    await tx`SELECT public.random_table()`;
  }));
  const oldest = await create(10);
  const blockers = [];
  for (let i = 20; i < 57; i++) blockers.push(await create(i, 50));
  const own = await create(11, 90);
  const page = await actor(11, tx => tx`SELECT count(*) FILTER(WHERE id=${oldest})::int r FROM public.list_waiting_games()`);
  assert.equal(page, 0);
  const choice = await offer(11);
  assert.equal(choice.stake, 10);
  assert.equal((await offer(11, choice.id, false)).game_id, oldest);
  await cancel(10, oldest);
  assert.equal((await offer(11)).state, 'empty');
  await cancel(11, own);
  for (const [i, id] of blockers.entries()) await cancel(i + 20, id);

  stage = 'manual, invitation, exclusion and repeated proposals';
  const game = await create(0);
  assert.equal((await offer(0)).state, 'empty');
  const manual = await offer(1);
  await join(1, game);
  assert.equal((await offer(1, manual.id, true)).state, 'unavailable');
  assert.equal((await offer(1)).state, 'empty');
  const pending = await offer(8);
  await actor(8, tx => tx`SELECT public.self_exclude_demo(1) r`);
  await denied(offer(8, pending.id, true));
  assert.equal((await offer(8, pending.id, false)).state, 'declined');
  const overdrawn = await offer(12);
  const other = await create(12, 100);
  assert.equal((await offer(12, overdrawn.id, true)).state, 'unavailable');
  await cancel(12, other);

  await sql`INSERT INTO friendships(user1_id,user2_id,sender_id,status)
    VALUES(least(${ids[0]}::uuid,${ids[2]}::uuid),greatest(${ids[0]}::uuid,${ids[2]}::uuid),${ids[0]},'accepted')`;
  const invite = await actor(0, tx => tx`SELECT public.send_table_invite(${game},${ids[2]},'A') r`);
  const respond = (i, pids) => actor(i, tx => tx`SELECT public.respond_table_invite(${invite.id},true) r`, pids);
  await denied(respond(3));
  const invited = await race(lockProfile(2), [p => respond(2, p), p => respond(2, p)]);
  assert(invited.every(r => r.state === 'accepted' && r.game_id === game));
  const attempts = await race(lockProfile(3), Array.from({ length: 6 }, () => p => offer(3, null, null, p)));
  assert(attempts.every(r => r.id && r.id === attempts[0].id && r.occupied === 3));
  const proposals = [attempts[0], ...await Promise.all([4, 5, 6].map(i => offer(i)))];
  assert.equal(new Set(proposals.map(o => o.id)).size, 4);
  await denied(offer(7, proposals[0].id, true));
  const declined = await offer(7);
  const refused = await race(lockProfile(7), [false, false].map(value => p => offer(7, declined.id, value, p)));
  assert(refused.every(r => r.state === 'declined'));
  assert.equal((await offer(7, declined.id, true)).state, 'declined');
  assert.equal((await sql`SELECT count(*)::int n FROM game_players WHERE game_id=${game}`)[0].n, 3);
  for (let i = 3; i <= 8; i++) assert.equal(await balance(i), 100);

  stage = 'last seat';
  const answers = await race(tx => tx`SELECT FROM games WHERE id=${game} FOR UPDATE`,
    proposals.flatMap((o, index) => Array.from({ length: 2 }, () => p => offer(index + 3, o.id, true, p))));
  let accepted = 0;
  for (let i = 0; i < proposals.length; i++) {
    const result = answers[2 * i];
    assert.deepEqual(result, answers[2 * i + 1]);
    assert.equal(result.game_id, game);
    assert(['accepted', 'unavailable'].includes(result.state));
    const won = result.state === 'accepted';
    if (won) accepted++;
    assert.equal(await balance(i + 3), won ? 90 : 100);
  }
  assert.equal(accepted, 1);
  const hands = await sql`SELECT position,hand FROM game_players WHERE game_id=${game}`;
  assert.equal(hands.length, 4);
  assert(hands.every(h => h.hand.length === 10));
  assert.equal(new Set(hands.flatMap(h => h.hand)).size, 40);
  const [origins] = await sql`SELECT
    (SELECT count(*)::int FROM audit_logs WHERE entity_id=${game} AND action='demo_seat_taken') seats,
    (SELECT count(*)::int FROM transactions WHERE reference_id=${game} AND type='bet') debits,
    (SELECT count(*)::int FROM audit_logs WHERE entity_id=${game} AND action='demo_invite_sent'
      AND user_id=${ids[0]} AND details->>'invite'=${invite.id}) invitations,
    (SELECT count(*)::int FROM audit_logs WHERE entity_id=${game} AND action='demo_invite_decision'
      AND user_id=${ids[2]} AND details->>'invite'=${invite.id} AND details->>'decision'='accepted') invited,
    (SELECT count(*)::int FROM game_players p WHERE game_id=${game} AND
      (SELECT count(*) FROM audit_logs a WHERE a.entity_id=p.game_id AND a.user_id=p.user_id AND
       a.action='demo_seat_taken' AND (details->>'position')::int=p.position AND details->>'team'=p.team)=1
      AND (SELECT count(*) FROM transactions t JOIN wallets w ON w.id=t.wallet_id WHERE w.user_id=p.user_id
        AND t.reference_id=p.game_id AND t.type='bet' AND amount=-10)=1) verified`;
  assert.deepEqual(origins, { seats: 4, debits: 4, invitations: 1, invited: 1, verified: 4 });

  stage = 'settlement and rollback';
  const finish = settlement({ sql, ids, actor, race, lockProfile });
  await finish(game, false);
  const separate = await create(0);
  for (const i of [1, 2, 3]) await join(i, separate);
  const rollback = await finish(separate, true);

  stage = 'unanswered proposal deadlines';
  const deadlines = await require('./gli-seats-deadline.cjs')({ sql, ids, create, offer, tick, blocked, cancel });
  stage = 'audit and conservation';
  const [audit] = await sql`SELECT count(*)::int AS offers,
    count(*) FILTER (WHERE decision='accepted')::int AS accepted,
    count(*) FILTER (WHERE decision='declined')::int AS declined,
    count(*) FILTER (WHERE decision='unavailable')::int AS unavailable,
    count(*) FILTER (WHERE decision='expired')::int AS expired,
    count(*) FILTER (WHERE decision IS NULL OR decided_at IS NULL OR decided_at<offered_at
      OR (decision='expired')<>(decided_at>=offered_at+interval '60 seconds')
      OR (SELECT count(*) FROM audit_logs a WHERE a.entity_id=o.game_id AND a.user_id=o.user_id
        AND action='demo_random_table_offer' AND details->>'offer'=o.id::text AND created_at=o.offered_at
        AND (details->>'expires_at')::timestamptz=o.offered_at+interval '60 seconds'
        AND (details->>'stake')::numeric=o.stake)<>1
      OR (SELECT count(*) FROM audit_logs a WHERE a.entity_id=o.game_id AND a.user_id=o.user_id
        AND action='demo_random_table_decision' AND details->>'offer'=o.id::text
        AND details->>'decision'=o.decision AND created_at=o.decided_at)<>1
      OR (decision='accepted' AND NOT EXISTS (SELECT FROM game_players p
        WHERE p.game_id=o.game_id AND p.user_id=o.user_id AND p.position=3)))::int AS discrepancies
    FROM private.table_offers o`;
  assert.equal(audit.discrepancies, 0);
  assert.equal(audit.accepted, 1);
  assert.equal(audit.expired, deadlines.proposals);
  const [ledger] = await sql`SELECT
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_random_table_offer') AS issued,
    (SELECT count(*)::int FROM audit_logs WHERE action='demo_random_table_decision') AS decisions,
    (SELECT count(*)::int FROM games WHERE status<>'finished') AS open,
    (SELECT count(*)::int FROM wallets w WHERE balance<>(SELECT sum(amount) FROM transactions t
     WHERE t.wallet_id=w.id)) AS mismatches,
    (SELECT sum(balance) FROM wallets)+(SELECT coalesce(sum(amount),0) FROM house_revenue) AS credits`;
  assert.equal(ledger.issued, audit.offers);
  assert.equal(ledger.decisions, audit.offers);
  assert.equal(ledger.open + ledger.mismatches, 0);
  assert.equal(Number(ledger.credits), ids.length * 100);
  return { measuredAt: new Date().toISOString(), elapsedMs: round(performance.now() - started), version,
    target: 'disposable-native-postgresql', syntheticAccounts: ids.length, connections: 9,
    eligibility: { nonDeclaredDenied: true, wrongCountryDenied: true, missingTermsDenied: true,
      selfExclusionRechecked: true, ownAndOccupiedExcluded: true, balanceRechecked: true,
      onlyAffordableBeyondFirstPage: true, foreignInvitationAndOfferDenied: true },
    lastSeat: { simultaneousRequestsForOneOffer: attempts.length, distinctOfferIds: 1,
      contenders: proposals.length, confirmedBlockedBackends: answers.length,
      accepted, unavailable: proposals.length - accepted, matchingDuplicateReplies: proposals.length,
      manualJoinReclassifiedAsRandom: false, dealDistinctCards: 40, ...origins },
    deadlines, rollback, audit, ledger };
}
withIsolatedPostgres(exercise, { max: 9 }).then(report => {
  console.log(JSON.stringify(report, null, 2));
}).catch(error => {
  console.error('FAIL gli-seats:', stage, error.code, error.message, error.where ?? '');
  process.exitCode = 1;
});
