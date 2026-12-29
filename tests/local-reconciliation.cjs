// Called by the isolated Supabase runner only after all synthetic games stop.
// One consistent, read-only snapshot. No account IDs, cards or per-game results
// leave this module, including in failure messages. All arithmetic is in cents.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

class ReconciliationError extends Error {}
function check(ok, reason) {
  if (!ok) throw new ReconciliationError(reason);
}
function feature(name) {
  const box = { exports: {}, require: relative => feature(relative.replace('./', '')) };
  const source = fs.readFileSync(path.join(__dirname, '../src/features/game', name + '.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, box);
  return box.exports;
}
function group(rows, field) {
  const index = new Map();
  for (const row of rows) {
    const key = row[field];
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }
  return index;
}
const sum = rows => rows.reduce((total, row) => total + row.cents, 0);

module.exports = async function reconcile({ sql, url, accounts }) {
  const hosts = [sql?.options?.host].flat();
  check(url === 'http://127.0.0.1:56741' && hosts.length && hosts.every(host => host === '127.0.0.1')
    && !sql.options.path, 'Expected the isolated loopback project');
  const known = new Set(accounts.map(account => account.id));
  check(known.size >= 4 && known.size === accounts.length, 'Expected distinct synthetic accounts');
  const { recallGame } = feature('recall');
  const { timeoutCard } = feature('table-state');
  try {
    return await sql.begin('isolation level repeatable read read only', async tx => {
      const [scope] = await tx`SELECT
        (SELECT count(*)::int FROM auth.users) AS accounts,
        (SELECT count(*)::int FROM private.welcome_credits) AS welcomed,
        (SELECT count(*)::int FROM public.withdrawals) AS withdrawals,
        (SELECT count(*)::int FROM public.games WHERE status <> 'finished') AS open,
        (SELECT count(*)::int FROM public.game_receipts) AS receipts`;
      check(scope.open === 0, 'Unfinished sessions present');
      check(scope.accounts === known.size && scope.welcomed === known.size && !scope.withdrawals,
        'Expected only synthetic accounts with welcome credits and no withdrawals');
      const wallets = await tx`SELECT w.user_id, (w.balance*100)::int AS cents,
          w.currency='MZN' AND w.ledger_mode='beta' AND u.email LIKE '%@example.invalid' AS synthetic
        FROM public.wallets w JOIN auth.users u ON u.id=w.user_id
        JOIN private.welcome_credits c ON c.user_id=w.user_id`;
      check(wallets.length === known.size && new Set(wallets.map(w => w.user_id)).size === known.size
        && wallets.every(w => known.has(w.user_id) && w.synthetic), 'Unexpected wallet scope');

      // Retain PostgreSQL microseconds when ordering the ledger and moves.
      const entries = await tx`SELECT w.user_id, t.type, t.reference_id, t.ledger_mode,
          (t.amount*100)::int AS cents, (extract(epoch FROM t.created_at)*1000000)::float8 AS stamp
        FROM public.transactions t JOIN public.wallets w ON w.id=t.wallet_id ORDER BY t.created_at`;
      const ledgers = group(entries, 'user_id');
      for (const wallet of wallets) {
        const ledger = ledgers.get(wallet.user_id) ?? [];
        const bonus = ledger.filter(e => e.type === 'bonus');
        check(bonus.length === 1 && bonus[0].reference_id === wallet.user_id && bonus[0].cents === 10000
          && ledger[0] === bonus[0], 'Incorrect initial credit');
        let balance = 0;
        for (const entry of ledger) {
          check(entry.ledger_mode === 'beta' && entry.stamp > 0 && entry.reference_id
            && ['bonus', 'bet', 'refund', 'win'].includes(entry.type), 'Unexpected ledger entry');
          balance += entry.cents;
          check(balance >= 0, 'Negative running balance');
        }
        check(balance === wallet.cents, 'Wallet does not reconcile with its ledger');
      }

      // The cancellation RPC deletes waiting tables. Audit records and the
      // journal are required to distinguish these refunds from a drawn game.
      const events = await tx`SELECT entity_id AS game_id,user_id,action,
          (extract(epoch FROM created_at)*1000000)::float8 AS stamp,
          ((details->>'stake')::numeric*100)::int AS stake, details->>'team' AS team,
          (details->>'seat')::int AS seat, details->>'winner_team' AS winner,
          (details->>'score_a')::int AS score_a, (details->>'score_b')::int AS score_b,
          ((details->>'total_pot')::numeric*100)::int AS pot,
          ((details->>'house_fee')::numeric*100)::int AS fee
        FROM public.audit_logs WHERE entity_type='game'
          AND action IN ('create_game','join_game','game_end','demo_table_cancelled') ORDER BY created_at`;
      const audits = group(events, 'game_id');
      const postings = group(entries.filter(e => e.type !== 'bonus'), 'reference_id');
      const games = await tx`SELECT g.id, g.status, g.host_id, g.ledger_mode, (g.stake*100)::int AS stake,
          g.trump_card,g.trump_suit,g.score_a,g.score_b,g.winner_team,g.current_round,g.current_trick,
          e.game_id IS NOT NULL AND c.game_id IS NOT NULL AS settled
        FROM public.games g LEFT JOIN private.game_effects e ON e.game_id=g.id
        LEFT JOIN private.commission_effects c ON c.game_id=g.id`;
      const finished = new Map(games.map(game => [game.id, game]));
      check(games.length > 0 && scope.receipts === games.length * 4, 'Incomplete games or receipt count');
      check([...finished.keys(), ...postings.keys()].every(id => audits.has(id)), 'Missing table audits');
      const seats = group(await tx`SELECT p.game_id,p.user_id,p.position,p.team,p.hand,p.tricks_won,
          (r.received*100)::int AS received,(r.table_fee*100)::int AS fee,(r.balance_after*100)::int AS closing,
          (extract(epoch FROM r.recorded_at)*1000000)::float8 AS receipt_stamp
        FROM public.game_players p LEFT JOIN public.game_receipts r USING(game_id,user_id)
        ORDER BY p.position`, 'game_id');
      const moves = group(await tx`SELECT game_id,player_id,card,trick_number,round_number,automatic,
          played_at, (extract(epoch FROM played_at)*1000000)::float8 AS stamp
        FROM public.game_moves ORDER BY game_id,played_at`, 'game_id');
      const fees = await tx`SELECT game_id,(amount*100)::int AS cents FROM public.house_revenue`;
      const revenue = group(fees, 'game_id');
      check([...revenue.keys()].every(id => finished.has(id)), 'Unattributed house revenue');

      let cancelled = 0, waitingRefunds = 0, draws = 0, automatic = 0, automaticGames = 0;
      let recalled = 0, tricks = 0, totalMoves = 0, waitingCents = 0, paidCents = 0;
      for (const [id, audit] of audits) {
        const game = finished.get(id);
        const participants = seats.get(id) ?? [];
        const arrivals = audit.filter(e => e.action === 'create_game' || e.action === 'join_game');
        const departures = audit.filter(e => e.action === 'game_end' || e.action === 'demo_table_cancelled');
        const host = arrivals[0], end = departures[0];
        check(host?.action === 'create_game' && arrivals.slice(1).every(e => e.action === 'join_game')
          && host.stake > 0 && departures.length === 1 && end.stamp >= host.stamp, 'Table lifecycle mismatch');
        const stake = host.stake;
        if (!game) {
          check(end.action === 'demo_table_cancelled' && end.user_id === host.user_id, 'Missing host cancellation');
          cancelled++;
        } else {
          check(end.action === 'game_end' && game.settled && game.ledger_mode === 'beta' && game.stake === stake
            && game.host_id === host.user_id && game.current_round === 1 && game.current_trick === 10,
          'Finished table or settlement mismatch');
          const plays = moves.get(id) ?? [];
          const replay = recallGame(game, participants, plays);
          check(replay?.length === 10 && game.score_a + game.score_b === 120, 'Product replay failed');
          for (const seat of participants) {
            const won = replay.filter(t => t.winner.user_id === seat.user_id).flatMap(t => t.cards.map(m => m.card));
            check(seat.hand?.length === 0 && JSON.stringify(won) === JSON.stringify(seat.tricks_won),
              'Final hand or captured cards mismatch');
          }
          check(game.trump_card?.split('-')[0] === game.trump_suit &&
            plays.some(m => m.card === game.trump_card && m.player_id === participants[0].user_id),
          'Trump card or original dealer mismatch');
          let timed = 0;
          for (const [i, play] of plays.entries()) {
            check(play.round_number === 1 && typeof play.automatic === 'boolean'
              && play.stamp > (i ? plays[i - 1].stamp : host.stamp), 'Invalid play order or origin');
            if (play.automatic) {
              const remaining = plays.slice(i).filter(m => m.player_id === play.player_id).map(m => m.card);
              const lead = i % 4 ? plays[i - i % 4].card : undefined;
              check(play.card === timeoutCard(remaining, lead), 'Automatic play does not match the timeout rule');
              timed++;
            }
          }
          automatic += timed;
          if (timed) automaticGames++;
          totalMoves += plays.length;
          tricks += replay.length;
          recalled++;
        }

        const draw = game?.winner_team === 'Draw';
        if (draw) draws++;
        const prize = Math.round(stake * 8 / 5);
        const fee = !game || draw ? 0 : stake * 4 - 2 * prize;
        const charges = revenue.get(id) ?? [];
        check(charges.length === (fee ? 1 : 0) && sum(charges) === fee, 'Commission mismatch');
        if (game) check(end.winner === game.winner_team && end.score_a === game.score_a
          && end.score_b === game.score_b && end.pot === stake * 4 && end.fee === fee, 'Settlement audit mismatch');

        const individual = group(postings.get(id) ?? [], 'user_id');
        const admissions = group(arrivals, 'user_id');
        check(individual.size === admissions.size && participants.every(p => individual.has(p.user_id)),
          'Unmatched table participants');
        for (const [user, visits] of admissions) {
          const journal = individual.get(user) ?? [];
          const seat = participants.find(p => p.user_id === user);
          let cursor = 0;
          for (const [i, visit] of visits.entries()) {
            const bet = journal[cursor++];
            check(known.has(user) && visit.stake === stake && bet?.type === 'bet' && bet.cents === -stake
              && bet.stamp === visit.stamp && visit.stamp <= end.stamp, 'Stake debit or entry audit mismatch');
            if (!seat || i < visits.length - 1) {
              const refund = journal[cursor++];
              check(refund?.type === 'refund' && refund.cents === stake && refund.stamp >= bet.stamp
                && refund.stamp <= end.stamp, 'Missing waiting-table refund');
              waitingRefunds++;
              waitingCents += refund.cents;
            } else {
              check(visit.action === 'create_game' ? seat.position === 0 :
                visit.seat === seat.position && visit.team === seat.team, 'Seat audit mismatch');
            }
          }
          if (seat) {
            const received = draw ? stake : seat.team === game.winner_team ? prize : 0;
            if (received) {
              const payout = journal[cursor++];
              check(payout?.type === (draw ? 'refund' : 'win') && payout.cents === received
                && payout.stamp === end.stamp, 'Incorrect settlement payment');
            }
            const balance = sum(ledgers.get(user).filter(e => e.stamp <= seat.receipt_stamp));
            check(seat.receipt_stamp >= end.stamp && seat.received === received && seat.fee === fee
              && seat.closing === balance && sum(journal) === received - stake, 'Individual receipt mismatch');
            paidCents += received;
          }
          check(cursor === journal.length, 'Extra table payment');
        }
      }
      const issued = known.size * 10000, remaining = sum(wallets), retained = sum(fees);
      const debits = entries.filter(e => e.type === 'bet');
      check(issued === remaining + retained && -sum(debits) === waitingCents + paidCents + retained,
        'Conservation of demo credits failed');
      return { measuredAt: new Date().toISOString(), target: 'local-supabase', synthetic: true,
        snapshot: 'repeatable read, read only', currency: 'demo credits', accounts: known.size,
        finished: games.length, recalled, cancelled, open: scope.open, draws, tricks, moves: totalMoves,
        automaticGames, automatic, manual: totalMoves - automatic, receipts: scope.receipts,
        transactions: entries.length, debits: debits.length, waitingRefunds,
        totals: { issued: issued / 100, debited: -sum(debits) / 100, waitingRefunds: waitingCents / 100,
          settlementsPaid: paidCents / 100, wallets: remaining / 100, house: retained / 100,
          difference: (issued - remaining - retained) / 100 } };
    });
  } catch (error) {
    if (error instanceof ReconciliationError) throw error;
    throw new Error('Local reconciliation failed during snapshot or replay');
  }
};
