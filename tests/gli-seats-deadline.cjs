// Real wall time. Neither offered_at nor any clock is backdated.
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');

module.exports = async function deadlines({ sql, ids, create, offer, tick, blocked, cancel }) {
  const game = await create(10);
  const proposed = new Map();
  for (let i = 13; i < ids.length; i++) {
    const result = await offer(i);
    assert.equal(result.state, 'offered');
    assert.equal(result.occupied, 1);
    proposed.set(i, result.id);
  }
  const remaining = async tx => {
    const [range] = await tx`SELECT
      extract(epoch FROM min(offered_at)+interval '60 seconds'-clock_timestamp())*1000 AS earliest,
      extract(epoch FROM max(offered_at)+interval '60 seconds'-clock_timestamp())*1000 AS latest
      FROM private.table_offers WHERE game_id=${game}`;
    return { earliest: Number(range.earliest), latest: Number(range.latest) };
  };
  assert.equal(await tick(), 0);
  const initial = await remaining(sql);
  assert(initial.earliest > 10000);
  await sleep(Math.floor(initial.earliest - 5000));
  const pids = [];
  let first, second, beforeExpiryMs, firstBatch, parallelBatches;
  await sql.begin(async gate => {
    // One account's profile is temporarily busy. Another acceptance must
    // wait on its wallet while holding the table lock, blocking a third.
    await gate`SELECT FROM profiles WHERE id=${ids[13]} FOR UPDATE`;
    await gate`SELECT FROM wallets WHERE user_id=${ids[14]} FOR UPDATE`;
    first = Promise.allSettled([offer(14, proposed.get(14), true, pids)]);
    await blocked(gate, pids, 1);
    second = Promise.allSettled([offer(15, proposed.get(15), true, pids)]);
    await blocked(gate, pids, 2);
    const [chain] = await gate`SELECT pg_backend_pid()=ANY(pg_blocking_pids(${pids[0]})) AS wallet,
      ${pids[0]}::int=ANY(pg_blocking_pids(${pids[1]})) AS game`;
    assert(chain.wallet && chain.game);
    const interval = await remaining(gate);
    beforeExpiryMs = Math.floor(interval.earliest);
    assert(beforeExpiryMs > 0);
    await sleep(Math.ceil(interval.latest) + 60);
    assert((await remaining(gate)).latest < 0);
    // The sweep must not wait on accounts answering the proposal.
    firstBatch = await tick();
    assert.equal(firstBatch, 200);
    parallelBatches = await Promise.all([tick(), tick()]);
    assert.equal(parallelBatches[0] + parallelBatches[1], proposed.size - 203);
    const [{ n }] = await gate`SELECT count(*)::int n FROM private.table_offers WHERE decision IS NULL`;
    assert.equal(n, 3);
  });
  for (const waiting of [first, second]) {
    const [result] = await waiting;
    if (result.status === 'rejected') throw result.reason;
    assert.equal(result.value.state, 'expired');
  }
  const afterRelease = await tick();
  assert.equal(afterRelease, 1);
  assert.equal(await tick(), 0);
  assert.equal((await offer(13, proposed.get(13), true)).state, 'expired');
  const [expiry] = await sql`SELECT count(*)::int AS proposals,
    count(*) FILTER(WHERE details->>'source'='watchdog')::int AS unanswered,
    count(*) FILTER(WHERE details->>'source'='request')::int AS delayedResponses,
    round(min(extract(epoch FROM o.decided_at-o.offered_at))*1000,2)::float8 AS min_ms,
    round(max(extract(epoch FROM o.decided_at-o.offered_at))*1000,2)::float8 AS max_ms
    FROM private.table_offers o JOIN audit_logs a ON a.details->>'offer'=o.id::text
    WHERE o.game_id=${game} AND o.decision='expired' AND a.action='demo_random_table_decision'`;
  assert.equal(expiry.proposals, proposed.size);
  assert.equal(expiry.delayedresponses, 2);
  assert.equal(expiry.unanswered, proposed.size - 2);
  assert(expiry.min_ms >= 60000);
  const [counts] = await sql`SELECT
    (SELECT count(*)::int FROM transactions WHERE reference_id=${game} AND type='bet') debits,
    (SELECT count(*)::int FROM game_players WHERE game_id=${game}) seats,
    (SELECT count(*)::int FROM private.table_offers WHERE decision IS NULL) pending`;
  assert.deepEqual(counts, { debits: 1, seats: 1, pending: 0 });
  await cancel(10, game);
  return { ...expiry, deadlineMs: 60000, bothBlockedBeforeExpiryMs: beforeExpiryMs,
    walletWaitExpired: true, tableWaitExpired: true, firstBatch, parallelBatches, afterRelease,
    repeatedSweep: 0, pending: counts.pending, newSeats: counts.seats - 1, newDebits: counts.debits - 1 };
};
