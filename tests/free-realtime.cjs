// Integration workload for an isolated Supabase stack prepared by the caller.
// No login, external credentials or service key. Returns aggregate counters only.
const { createClient } = require('@supabase/supabase-js');
const { setTimeout: sleep } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const now = () => performance.now();
const round = value => Number(value.toFixed(2));
class ScenarioFailure extends Error {}
function check(ok, label) { if (!ok) throw new ScenarioFailure(label); }
function timings(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const p = q => round(sorted[Math.ceil(sorted.length * q / 100) - 1]);
  return { n: sorted.length, p50: p(50), p95: p(95), p99: p(99), max: p(100) };
}

// Half-open sliding window, including bursts split across a wall-clock second.
function meter() {
  let total = 0, peak = 0;
  const recent = [];
  function trim(t) { while (recent.length && recent[0] <= t - 1000) recent.shift(); }
  return {
    add() {
      const t = now();
      trim(t);
      recent.push(t);
      total++;
      peak = Math.max(peak, recent.length);
    },
    async reserveRoom(n, target = 60) {
      for (;;) {
        const t = now();
        trim(t);
        if (recent.length + n <= target) return;
        await sleep(Math.max(1, Math.ceil(recent[0] + 1001 - t)));
      }
    },
    stats() { return { total, peakPerSecond: peak }; },
  };
}

async function batches(items, width, fn, interval = 0) {
  for (let i = 0; i < items.length; i += width) {
    const start = now();
    const results = await Promise.allSettled(items.slice(i, i + width).map((item, j) => fn(item, i + j)));
    const failure = results.find(r => r.status === 'rejected');
    if (failure) throw failure.reason;
    if (interval && i + width < items.length) await sleep(Math.max(0, interval - (now() - start)));
  }
}

module.exports = async function run({ url, anonKey, accounts, sql, full = false }) {
  check(/^http:\/\/(127\.0\.0\.1|localhost):56741\/?$/.test(url), 'Loopback Supabase URL required');
  const dbHosts = [sql?.options?.host].flat();
  check(dbHosts.length && dbHosts.every(h => h === '127.0.0.1' || h === 'localhost') &&
    !sql.options.path, 'Loopback PostgreSQL required');
  check(accounts.length === 140 && new Set(accounts.map(a => a.id)).size === 140 &&
    accounts.every(a => a.access_token && /^[0-9a-f-]{36}$/i.test(a.id)), 'Expected 140 distinct local sessions');
  const origin = new URL(url).origin;
  const started = now();
  const joins = meter(), changes = meter(), frames = meter(), traffic = meter();
  const http = {}, ackToEvent = [], ackToViews = [], playToViews = [];
  let activeSockets = 0, peakSockets = 0, openedSockets = 0, subscriptions = 0;
  let profileEvents = 0, tableEvents = 0, verifiedViews = 0, liveMs, reconnectMs;
  let phase = 'preflight', fault, walletEvents = 0, privateEvents = 0;
  const expectedSubscriptions = full ? 665 : 242;
  const players = accounts.map(({ id, access_token }) => ({
    id, token: access_token, profiles: 0, events: 0,
  }));
  const games = Array.from({ length: 25 }, (_, i) => ({
    members: players.slice(i * 4, i * 4 + 4), moves: 0,
  }));
  const waiting = players.slice(100, 120).map(host => ({ members: [host] }));
  const seekers = players.slice(120);

  class LoopbackSocket extends WebSocket {
    constructor(address) {
      check(new URL(address).origin === origin.replace('http:', 'ws:'), 'Unexpected WebSocket origin');
      super(address);
      let opened = false;
      this.addEventListener('open', () => {
        opened = true;
        openedSockets++;
        peakSockets = Math.max(peakSockets, ++activeSockets);
      });
      this.addEventListener('close', () => { if (opened) activeSockets--; });
      this.addEventListener('message', () => { frames.add(); traffic.add(); });
    }
    send(frame) {
      traffic.add();
      if (typeof frame === 'string' && frame.includes('"phx_join"')) joins.add();
      return super.send(frame);
    }
  }

  function connect(player) {
    const client = createClient(origin, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      accessToken: async () => player.token,
      realtime: { transport: LoopbackSocket },
      global: { fetch: (input, init) => {
        const target = new URL(input);
        check(target.origin === origin && target.pathname.startsWith('/rest/v1/rpc/'), 'Unexpected HTTP target');
        return fetch(target, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
      } },
    });
    player.client = client;
    return client;
  }
  async function until(predicate, label, timeout = 8000, closing = false) {
    const limit = now() + timeout;
    while (!predicate()) {
      if (!closing) check(!fault, fault);
      check(now() < limit, label);
      await sleep(5);
    }
  }
  async function subscribe(player, table, id) {
    const client = player.client;
    const channel = client.channel('local-' + table);
    const key = ({wallets:'user_id',chat_messages:'receiver_id',table_invites:'to_user_id'})[table] || 'id';
    const operation = ['chat_messages','table_invites'].includes(table) ? 'INSERT' : 'UPDATE';
    channel.on('postgres_changes', { schema: 'public', table, event: operation, filter: key+'=eq.' + id }, event => {
      changes.add();
      if (event.new?.[key] !== id || event.errors?.length) {
        fault = 'Unexpected or incomplete filtered notification';
        return;
      }
      if (table === 'profiles') {
        player.profiles++;
        profileEvents++;
      } else if (table === 'wallets') {
        walletEvents++;
      } else if (table !== 'games') {
        privateEvents++;
      } else {
        player.events++;
        player.received = now();
        tableEvents++;
      }
    });
    await new Promise((resolve, reject) => {
      channel.subscribe(status => {
        if (status === 'SUBSCRIBED') {
          subscriptions++;
          resolve();
        } else if (player.client === client) {
          fault = 'Subscription failed: ' + table + ' ' + status;
          reject(new ScenarioFailure(fault));
        }
      }, 10000);
    });
  }
  async function profile(player) {
    await connect(player).realtime.setAuth(player.token);
    await subscribe(player, 'profiles', player.id);
    if (full) await Promise.all(['wallets','chat_messages','table_invites'].map(table=>subscribe(player, table, player.id)));
  }
  function disconnect(player) {
    const client = player.client;
    player.client = null;
    client?.realtime.disconnect();
  }
  async function rpc(player, name, args = {}) {
    check(!fault, fault);
    const start = now();
    const { data, error, status } = await player.client.rpc(name, args);
    (http[name] ??= []).push(now() - start);
    const code = /^[A-Z0-9_]{1,14}$/.test(error?.code) ? error.code : '';
    check(!error && (name === 'touch_last_seen' || (data != null && !data.error)),
      'RPC failed: ' + name + ' HTTP ' + status + ' ' + code);
    return data;
  }

  // Verify a complete, identical public projection and private hand isolation
  // from independent authenticated requests after a notification to every seat.
  async function readViews(board) {
    const views = await Promise.all(board.members.map(p => rpc(p, 'get_table_state', { p_game_id: board.id })));
    let common;
    for (const [i, view] of views.entries()) {
      const { server_now, ...game } = view.game;
      check(game.id === board.id && view.players.length === 4, 'Incomplete table state');
      const counts = view.players.map(p => [p.user_id, p.position, p.team, p.card_count]);
      const shared = JSON.stringify([game, counts]);
      check(!common || common === shared, 'Public projections disagree');
      common = shared;
      const user = board.members[i];
      check(view.players.every(p => p.hand.length === (p.user_id === user.id ? p.card_count : 0)),
        'Inconsistent private hand projection');
      const self = view.players.find(p => p.user_id === user.id);
      check(self && counts.reduce((sum, p) => sum + p[3], 0) === 40 - board.moves, 'Unexpected card count');
      user.hand = self.hand;
      user.position = self.position;
      verifiedViews++;
    }
    board.game = views[0].game;
    check(board.game.status === (board.moves === 40 ? 'finished' : 'playing'), 'Unexpected table status');
  }
  async function play(board) {
    const actor = board.members.find(p => p.position === board.game.current_turn);
    const lead = board.game.current_trick_cards[0]?.card.split('-')[0];
    const card = actor.hand.find(c => c.split('-')[0] === lead) ?? actor.hand[0];
    const previous = board.members.map(p => p.events);
    const start = now();
    const result = await rpc(actor, 'process_play_card', {
      p_game_id: board.id, p_card: card, p_acting_user_id: actor.id, p_expected_turn: board.game.turn_started_at,
    });
    const ack = now();
    check(result.success, 'Card not accepted');
    board.moves++;
    await until(() => board.members.every((p, i) => p.events > previous[i]), 'Missing table delivery');
    // Realtime can arrive before PostgREST returns the commit acknowledgement.
    ackToEvent.push(Math.max(0, ...board.members.map(p => p.received - ack)));
    await readViews(board);
    ackToViews.push(now() - ack);
    playToViews.push(now() - start);
  }
  let hostSearch;
  async function lobby(player, search) {
    const rows = await rpc(player, 'list_waiting_games', { p_search: search, p_offset: 0 });
    check(rows.length && rows.every(r => waiting.some(w => w.id === r.id) && r.game_players.length === 1),
      'Unexpected lobby contents');
    if (!search) {
      check(new Set(rows.map(r => r.id)).size === 20, 'Lobby missing a waiting table');
      hostSearch ??= rows[0].profiles.username;
      check(hostSearch, 'Missing synthetic host name');
    } else {
      check(rows.some(r => r.profiles.username === search) &&
        rows.every(r => r.profiles.username.toLowerCase().includes(search.toLowerCase())), 'Host search mismatch');
    }
  }
  async function scenario() {
    const [existing] = await sql`SELECT count(*)::int AS n FROM public.games WHERE status IN ('waiting','playing')`;
    check(!existing.n, 'Expected a fresh isolated database without active tables');
    phase = 'profile subscriptions';
    // Measure real join frames, including the additional dashboard channels.
    await batches(players, full ? 2 : 4, profile, full ? 460 : 225);
    await sleep(700);
    check(activeSockets === 140 && players.every(p => p.client.realtime.isConnected()), 'Socket count mismatch');
    phase = 'profile heartbeat';
    await batches(players, 6, async p => {
      await changes.reserveRoom(6, 48);
      await rpc(p, 'dashboard_heartbeat');
    }, 165);
    // On a quick retry a heartbeat can legitimately skip the row update for
    // 30 seconds. Exercise the original own-profile RPC only for missing hints.
    await sleep(600);
    await batches(players.filter(p => !p.profiles), 5, async p => {
      await changes.reserveRoom(5, 40);
      await rpc(p, 'touch_last_seen');
    }, 165);
    await until(() => players.every(p => p.profiles > 0), 'Missing profile heartbeat delivery');
    let heartbeatAt = now() + 55000;
    let nextProfile = 0;
    if (full) await sleep(1100);
    phase = 'creation';
    await batches([...games, ...waiting], 6, async board => {
      const host = board.members[0];
      const result = await rpc(host, 'process_create_game', { p_user_id: host.id, p_stake: 10 });
      check(result.success && result.game_id, 'Creation failed');
      board.id = result.game_id;
    }, full ? 265 : 0);
    phase = 'joining';
    for (const seat of [1, 2, 3]) {
      await batches(games, 6, async board => {
        const p = board.members[seat];
        const result = await rpc(p, 'process_join_game', {
          p_user_id: p.id, p_game_id: board.id, p_preferred_team: null,
        });
        check(result.success && (seat < 3 || result.dealt), 'Join or deal failed');
      }, full ? 265 : 0);
    }
    if (full) await until(()=>walletEvents>=120,'Missing entry balance notification');
    phase = 'game subscriptions';
    await batches(games, 1, board => Promise.all(board.members.map(p => subscribe(p, 'games', board.id))), 225);
    await sleep(650);
    await batches(games, 2, readViews);
    await batches(seekers, 5, p => lobby(p, ''));
    phase = 'mixed play and search';
    async function playRounds(from, to) {
      for (let turn = from; turn < to; turn++) {
        for (let i = 0; i < games.length; i += 3) {
          const slice = games.slice(i, i + 3);
          // Wait for every prior delivery before allocating more message capacity.
          const renew = full && now() >= heartbeatAt;
          const tick = renew ? players.slice(nextProfile,nextProfile+2) : [];
          if (renew) {
            nextProfile=(nextProfile+tick.length)%players.length;
            heartbeatAt = now() + (nextProfile ? 730 : 1450);
          }
          await changes.reserveRoom(slice.length * (turn===39 ? 8 : 4)+tick.length, 48);
          const start = now();
          await Promise.all([
            ...slice.map(play),
            ...tick.map(p=>rpc(p,'dashboard_heartbeat')),
            ...seekers.slice(i, i + 3).map(p => lobby(p, turn % 2 ? '' : hostSearch)),
          ]);
          await sleep(Math.max(0, (turn===39 ? 620 : 285) - (now() - start)));
        }
      }
    }
    await playRounds(0, 4);
    phase = 'reconnect';
    const board = games[0], returning = board.members[0], hand = returning.hand;
    const reconnectStart = now();
    disconnect(returning);
    await until(() => activeSockets === 139, 'Old socket did not close');
    await profile(returning);
    await subscribe(returning, 'games', board.id);
    await sleep(450);
    await readViews(board);
    check(activeSockets === 140 && JSON.stringify(returning.hand) === JSON.stringify(hand), 'Reconnection changed hand');
    reconnectMs = now() - reconnectStart;
    phase = 'complete online game';
    if (full) {
      await playRounds(4,40);
      check(games.every(g=>g.game.score_a+g.game.score_b===120 && g.moves===40),'Incomplete online games');
      const [payments] = await sql`select count(*)::int as n from game_receipts
        where game_id=any(${games.map(g=>g.id)}::uuid[]) and received>0`;
      await until(()=>walletEvents===120+payments.n,'Wallet and payout counts disagree');
    }
    while (board.moves < 40) {
      await changes.reserveRoom(4, 48);
      const start = now();
      await play(board);
      await sleep(Math.max(0, 155 - (now() - start)));
    }
    check(board.game.score_a + board.game.score_b === 120, 'Incorrect score total');
    check(activeSockets === 140 && subscriptions === expectedSubscriptions && joins.stats().total === subscriptions,
      'Unexpected Realtime subscription count');
    check(changes.stats().peakPerSecond <= 60 && joins.stats().peakPerSecond <= 60,
      'Realtime pacing target exceeded');
    check(frames.stats().peakPerSecond<=100,'Incoming frame budget exceeded');
    check(traffic.stats().peakPerSecond<=100,'Combined WebSocket message budget exceeded');
    check(!fault, fault);
    liveMs = now() - started;
  }

  // Cleanup happens after all sockets are closed. Only advance clocks for this
  // run's games, never operate on an unrelated active table in a reused stack.
  async function finishLocally() {
    const ids = games.map(g => g.id).filter(Boolean);
    let automaticMoves = 0;
    for (let step = 0; ids.length && step < 40; step++) {
      const advanced = await sql.begin(async tx => {
        const [foreign] = await tx`SELECT count(*)::int AS n FROM public.games
          WHERE status='playing' AND NOT (id=ANY(${ids}::uuid[]))`;
        check(foreign.n === 0, 'Unrelated active table detected');
        const affected = await tx`UPDATE public.games SET turn_started_at=now()-interval '31 seconds'
          WHERE status='playing' AND id=ANY(${ids}::uuid[]) RETURNING id`;
        if (!affected.length) return 0;
        await tx`SET LOCAL ROLE service_role`;
        await tx`SELECT set_config('request.jwt.claim.role','service_role',true),
          set_config('request.jwt.claims','{"role":"service_role"}',true)`;
        let processed = 0;
        do {
          const [{ result }] = await tx`SELECT public.process_expired_turns() AS result`;
          check(!result.failed && result.processed > 0, 'Automatic cleanup failed');
          processed += result.processed;
        } while (processed < affected.length);
        check(processed === affected.length, 'Unexpected automatic move count');
        return processed;
      });
      if (!advanced) break;
      automaticMoves += advanced;
    }
    // Cancel still-waiting tables using the host RPC and original session.
    const all = [...games, ...waiting].filter(b => b.id);
    const open = await sql`SELECT id FROM public.games WHERE status='waiting' AND id=ANY(${all.map(b => b.id)}::uuid[])`;
    await batches(open, 6, async row => {
      const host = all.find(b => b.id === row.id).members[0];
      const result = await host.client.rpc('process_cancel_game', { p_user_id: host.id, p_game_id: row.id });
      check(result.data?.success, 'Waiting table refund failed');
    });
    const [audit] = await sql`SELECT
      (SELECT count(*)::int FROM public.games WHERE id=ANY(${ids}::uuid[]) AND status='finished' AND score_a+score_b=120) AS finished,
      (SELECT count(*)::int FROM public.game_moves WHERE game_id=ANY(${ids}::uuid[])) AS moves,
      (SELECT count(*)::int FROM public.game_receipts WHERE game_id=ANY(${ids}::uuid[])) AS receipts`;
    return { automaticMoves, cancelled: open.length, ...audit };
  }

  try {
    const credits = async () => (await sql`select (coalesce((select sum(balance) from wallets),0)
      +coalesce((select sum(amount) from house_revenue),0))::numeric as total`)[0].total;
    const initialCredits = await credits();
    let interrupted;
    try {
      await scenario();
    } catch (error) {
      interrupted = error;
    } finally {
      for (const player of players) player.client?.realtime.disconnect();
      await until(() => activeSockets === 0, 'Socket cleanup timeout', 8000, true);
    }
    if (interrupted) {
      if ([...games, ...waiting].some(board => board.id)) {
        try { await finishLocally(); } catch { phase += ' (cleanup incomplete)'; }
      }
      throw interrupted;
    }
    phase = 'local cleanup';
    const cleanup = await finishLocally();
    const finalCredits = await credits();
    check(initialCredits===finalCredits,'Balance and table fees do not reconcile');
    check(traffic.stats().peakPerSecond<=100,'Combined WebSocket message budget exceeded on close');
    check(cleanup.finished === 25 && cleanup.automaticMoves === (full ? 0 : 864) && cleanup.receipts === 100 &&
      cleanup.moves === 1000 && cleanup.cancelled === 20, 'Unexpected final ledger counts');
    return {
      measuredAt: new Date().toISOString(), target: 'isolated-local-supabase',
      accounts: 140, tables: games.length, waiting: waiting.length, seekers: seekers.length,
      peakSockets, openedSockets, subscriptions, reconnectMs: round(reconnectMs), liveMs: round(liveMs),
      profileEvents, profileRetries: http.touch_last_seen?.length ?? 0, tableEvents, verifiedViews,
      onlineMoves: ackToViews.length, onlineFinished: full ? 25 : 1, walletEvents, privateEvents,
      channelJoins: joins.stats(), postgresChanges: changes.stats(), incomingFramesIncludingControl: frames.stats(),
      combinedWebSocketMessagesIncludingControl: traffic.stats(), initialCredits, finalCredits,
      httpMs: Object.fromEntries(Object.entries(http).map(([name, values]) => [name, timings(values)])),
      ackToAllNotificationsMs: timings(ackToEvent), ackToFourViewsMs: timings(ackToViews),
      playToFourViewsMs: timings(playToViews), cleanup,
    };
  } catch (error) {
    // Error objects from providers may contain access tokens or account identifiers.
    const safe = error instanceof ScenarioFailure ? error.message : 'Local integration failed';
    throw new Error(phase + ': ' + safe);
  }
};
