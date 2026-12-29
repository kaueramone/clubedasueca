// node tests/mobile-retry.cjs — disposable native PostgreSQL, no external HTTP.
// The fetch stand-in commits an authenticated RPC before dropping its response.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { withIsolatedPostgres } = require('./isolated-postgres.cjs');
const { createMobileNetwork } = require('./mobile-network.cjs');

async function exercise(sql) {
  const seed = 1206;
  const network = createMobileNetwork(seed);
  const users = Array.from({ length: 4 }, () => randomUUID());
  const started = performance.now();
  let game, losses = 0;
  const [{ version }] = await sql`SELECT version()`;

  function actor(id, fn) {
    return sql.begin(async tx => {
      await tx`SET LOCAL ROLE authenticated`;
      await tx`SELECT set_config('request.jwt.claim.sub',${id},true),
        set_config('request.jwt.claim.role','authenticated',true)`;
      return fn(tx);
    });
  }
  async function rpc(id, fn, drop = false) {
    const index = users.indexOf(id);
    assert(index >= 0);
    const controller = new AbortController();
    const lost = new Error('Simulated lost acknowledgement');
    const send = network.wrapFetch(index + 1, async () => {
      const result = await actor(id, fn); // postgres.js resolves after COMMIT
      if (drop) setTimeout(() => controller.abort(lost), 5); // during the return leg
      return result;
    });
    const pending = send('local-rpc', { signal: controller.signal });
    if (!drop) return pending;
    await assert.rejects(pending, error => error === lost);
    losses++;
  }
  for (const [i, id] of users.entries()) {
    await sql`INSERT INTO auth.users(id,email,raw_user_meta_data,email_confirmed_at) VALUES
      (${id},${'retry-' + i + '@example.invalid'},
      jsonb_build_object('birth_date','1990-01-01','full_name',${'Fixture Player ' + i}::text),now())`;
    await actor(id, async tx => {
      await tx`SELECT public.confirm_demo_eligibility('MZ',true)`;
      const [{ result }] = i === 0
        ? await tx`SELECT public.process_create_game(${id},10) AS result`
        : await tx`SELECT public.process_join_game(${id},${game},NULL) AS result`;
      assert(result.success);
      game = result.game_id;
    });
  }

  // The client keeps a request ID in memory until a successful send.
  const author = users[3], key = randomUUID(), text = 'Synthetic retry';
  const sendChat = (request, body = text, drop = false) => rpc(author, async tx => {
    const [{ id }] = await tx`SELECT public.send_game_message(${game},${body},${request}) AS id`;
    return id;
  }, drop);
  const history = id => rpc(id, tx => tx`SELECT id,text FROM public.game_messages
    WHERE game_id=${game} ORDER BY created_at,id`);
  await sendChat(key, text, true);
  const initial = await history(author);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].text, text);
  const retries = await Promise.all([sendChat(key), sendChat(key)]);
  assert(retries.every(id => id === initial[0].id));
  const reused = await sendChat(key, 'Different synthetic text');
  assert.equal(reused, initial[0].id);
  for (const rows of await Promise.all(users.map(history))) assert.deepEqual(rows, initial);

  // Control: local state lost after reloading and a second send after the rate limit.
  await sleep(2100);
  const second = await sendChat(randomUUID());
  const repeated = await history(author);
  assert.notEqual(second, initial[0].id);
  assert.deepEqual([...repeated], [...initial, { id: second, text }]);
  const chat = { sameKeyRetries: retries.length, sameKeyRows: initial.length,
    confirmedByParticipants: users.length, changedTextSameKeyReturnsOriginal: true,
    sameTextWithFreshKeyRows: repeated.length, duplicateAfterKeyLoss: true };

  // Compare complete rows, including the turn clock, private hands and ledger.
  async function snapshot() {
    const rows = {};
    for (const name of ['games', 'game_players', 'game_moves', 'game_messages', 'wallets',
      'transactions', 'private.game_effects', 'game_receipts', 'house_revenue']) {
      rows[name] = await sql`SELECT to_jsonb(t) AS data FROM ${sql(name)} AS t ORDER BY 1`;
    }
    return rows;
  }
  const view = id => rpc(id, async tx => {
    const [{ state }] = await tx`SELECT public.get_table_state(${game}) #- '{game,server_now}' AS state`;
    return state;
  });
  async function nextCard() {
    const [{ player }] = await sql`SELECT gp.user_id AS player FROM games g JOIN game_players gp
      ON gp.game_id=g.id AND gp.position=g.current_turn WHERE g.id=${game} AND g.status='playing'`;
    const state = await view(player);
    const lead = state.game.current_trick_cards[0]?.card.split('-')[0];
    const hand = state.players.find(p => p.user_id === player).hand;
    const card = hand.find(c => c.split('-')[0] === lead) ?? hand[0];
    assert.ok(card);
    return { player, card, turn: state.game.turn_started_at };
  }
  const play = ({ player, card, turn }, drop = false) => rpc(player, async tx => {
    const [{ result }] = await tx`SELECT public.process_play_card(${game},${card},${player},${turn}::text::timestamptz) AS result`;
    if (drop) assert(result.success, result.error);
    return result;
  }, drop);
  async function retry(move, expectedError) {
    const before = await snapshot();
    const result = await play(move);
    assert.match(result.error, expectedError);
    assert.deepEqual(await snapshot(), before);
    return result.error;
  }
  // The winner is unknown before the deal. Lose all four first-trick replies
  // so the eventual winner always has an unacknowledged card to retry.
  const firstTrick = new Map();
  const cards = {};
  for (let i = 0; i < 4; i++) {
    const move = await nextCard();
    await play(move, true);
    firstTrick.set(move.player, move);
    if (i === 0) cards.immediateRetry = await retry(move, /O turno mudou/);
  }
  assert.equal(firstTrick.size, 4);
  const lead = await nextCard();
  const previous = firstTrick.get(lead.player);
  const before = await Promise.all(users.map(view));
  for (const [i, state] of before.entries()) {
    assert.deepEqual(state.game, before[0].game);
    assert.equal(state.game.current_trick, 2);
    assert.equal(state.game.current_trick_cards.length, 0);
    assert.equal(state.game.previous_trick_cards.length, 4);
    assert(state.game.previous_trick_cards.some(c => c.card === previous.card && c.player_id === lead.player));
    assert.equal(state.players.find(p => p.position === state.game.current_turn).user_id, lead.player);
    for (const p of state.players) assert.equal(p.hand.length, p.user_id === users[i] ? 9 : 0);
  }
  cards.winnerRetryOnNextLead = await retry(previous, /O turno mudou/);
  // The card is still legal in this new trick. The old turn is the only
  // reason to reject the stale intent. Check that the ledger also stays put.
  cards.lateLegalCard = await retry({...lead,turn:previous.turn},/O turno mudou/);
  assert.deepEqual(await Promise.all(users.map(view)), before);
  cards.identicalRecoveredViews = 4;

  const pair = await Promise.all([play(lead), play(lead)]);
  cards.acceptedOfTwoConcurrentRequests = pair.filter(r => r.success).length;
  assert.equal(cards.acceptedOfTwoConcurrentRequests, 1);
  assert(pair.some(r => r.error?.includes('O turno mudou')));
  for (let i = 5; i < 39; i++) assert((await play(await nextCard())).success);
  const last = await nextCard();
  await play(last, true);
  cards.afterSettlementRetry = await retry(last, /Jogo não está ativo|O turno mudou/);
  const [ledger] = await sql`SELECT status,score_a+score_b AS points,
    (SELECT count(*)::int FROM game_moves) AS moves,
    (SELECT count(DISTINCT card)::int FROM game_moves) AS unique_cards,
    (SELECT sum(jsonb_array_length(hand))::int FROM game_players) AS unplayed,
    (SELECT count(*)::int FROM private.game_effects) AS settlements,
    (SELECT count(*)::int FROM transactions WHERE type='bet') AS debits,
    (SELECT count(*)::int FROM game_receipts r JOIN wallets w USING (user_id)
       WHERE r.balance_after=w.balance AND w.balance=90+r.received) AS reconciled_receipts,
    (SELECT sum(balance) FROM wallets)+(SELECT coalesce(sum(amount),0) FROM house_revenue) AS credits
    FROM games WHERE id=${game}`;
  assert.deepEqual(ledger, { status: 'finished', points: 120, moves: 40, unique_cards: 40,
    unplayed: 0, settlements: 1, debits: 4, reconciled_receipts: 4, credits: '400.00' });
  assert.equal(losses, 6);
  return { measuredAt: new Date().toISOString(), target: 'isolated-local-postgresql', version,
    scope: 'SQL RPCs, simulated HTTP delays and lost replies after commit, no real HTTP or WebSockets',
    elapsedMs: Math.round(performance.now() - started), seed, lostRepliesAfterCommit: losses,
    chat, cards, ledger, network: network.stats() };
}

withIsolatedPostgres(exercise, { max: 4 }).then(report => {
  console.log(JSON.stringify(report, null, 2));
}).catch(error => {
  console.error('Mobile retry check failed', error.code, error.message);
  process.exitCode = 1;
});
