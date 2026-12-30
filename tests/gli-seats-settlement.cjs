// Isolated cluster only. Abort inside the very first prize/refund posting.
const assert = require('node:assert/strict');

module.exports = ({ sql, ids, actor, race, lockProfile }) => {
  async function snapshot() {
    const tables = ['games', 'game_moves', 'game_players', 'wallets', 'transactions', 'audit_logs',
      'game_receipts', 'house_revenue', 'private.game_effects', 'private.commission_effects',
      'user_metrics', 'user_vip'];
    const state = {};
    for (const table of tables) state[table] = await sql`SELECT to_jsonb(t) FROM ${sql(table)} AS t ORDER BY 1`;
    return state;
  }
  return async (game, inject) => {
    for (let move = 1; move <= 40; move++) {
      const [{ player }] = await sql`SELECT p.user_id AS player FROM games g JOIN game_players p
        ON p.game_id=g.id AND p.position=g.current_turn WHERE g.id=${game} AND g.status='playing'`;
      const index = ids.indexOf(player);
      const state = await actor(index, tx => tx`SELECT public.get_table_state(${game}) r`);
      const hand = state.players.find(p => p.user_id === player).hand;
      const lead = state.game.current_trick_cards[0]?.card.split('-')[0];
      const card = hand.find(c => c.split('-')[0] === lead) ?? hand[0];
      const submit = pids => actor(index, tx => tx`SELECT public.process_play_card(${game},${card},
        ${player},${state.game.turn_started_at}::text::timestamptz) r`, pids);
      if (!inject || move < 40) {
        assert((await submit()).success);
        continue;
      }

      const before = await snapshot();
      await sql.unsafe(`
        CREATE FUNCTION private.test_abort_posting() RETURNS trigger
        LANGUAGE plpgsql SET search_path='' AS $$
        BEGIN
          IF (SELECT count(*) FROM public.game_moves WHERE game_id=NEW.reference_id)=40
             AND (SELECT status FROM public.games WHERE id=NEW.reference_id)='finished'
             AND (SELECT count(*) FROM public.transactions WHERE reference_id=NEW.reference_id
               AND type IN ('win','refund'))=1
             AND (SELECT balance FROM public.wallets WHERE id=NEW.wallet_id)=
                 (SELECT sum(amount) FROM public.transactions WHERE wallet_id=NEW.wallet_id) THEN
            RAISE EXCEPTION 'Injected failure after first credit' USING ERRCODE='P7901';
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER test_abort_posting AFTER INSERT ON public.transactions
          FOR EACH ROW WHEN (NEW.type IN ('win','refund')) EXECUTE FUNCTION private.test_abort_posting();
      `).simple();
      try {
        await assert.rejects(submit(), { code: 'P7901' });
        assert.deepEqual(await snapshot(), before);
      } finally {
        await sql.unsafe('DROP TRIGGER test_abort_posting ON public.transactions; DROP FUNCTION private.test_abort_posting()').simple();
      }
      const recovered = await actor(index, tx => tx`SELECT public.get_table_state(${game}) r`);
      assert.equal(recovered.game.turn_started_at, state.game.turn_started_at);
      assert.equal(recovered.game.turn_deadline, state.game.turn_deadline);
      assert.deepEqual(recovered.players, state.players);
      const results = await race(lockProfile(index), [submit, submit]);
      assert.equal(results.filter(r => r.success && r.game_over).length, 1);
      assert.equal(results.filter(r => r.error?.includes('turno')).length, 1);
      const settled = await snapshot();
      assert((await submit()).error?.includes('turno'));
      assert.deepEqual(await snapshot(), settled);
    }

    const [result] = await sql`SELECT score_a+score_b AS points,winner_team='Draw' AS draw,
      (SELECT count(*)::int FROM game_moves WHERE game_id=g.id) AS moves,
      (SELECT count(DISTINCT card)::int FROM game_moves WHERE game_id=g.id) AS cards,
      (SELECT count(*)::int FROM private.game_effects WHERE game_id=g.id) AS settlements,
      (SELECT count(*)::int FROM private.commission_effects WHERE game_id=g.id) AS commissions,
      (SELECT count(*)::int FROM audit_logs WHERE entity_id=g.id AND action='game_end') AS outcomes,
      (SELECT count(*)::int FROM transactions WHERE reference_id=g.id AND type='bet') AS debits,
      (SELECT count(*)::int FROM transactions WHERE reference_id=g.id AND type IN ('win','refund')) AS payments,
      (SELECT coalesce(sum(amount),0)::int FROM house_revenue WHERE game_id=g.id) AS fee,
      (SELECT count(*)::int FROM game_receipts r JOIN game_players p USING(game_id,user_id)
        JOIN wallets w USING (user_id) WHERE r.game_id=g.id AND r.balance_after=w.balance
        AND r.received=CASE WHEN g.winner_team='Draw' THEN 10 WHEN p.team=g.winner_team THEN 16 ELSE 0 END
        AND r.table_fee=CASE WHEN g.winner_team='Draw' THEN 0 ELSE 8 END
        AND r.received-10=(SELECT sum(amount) FROM transactions t WHERE t.wallet_id=w.id AND reference_id=g.id)
      ) AS receipts FROM games g WHERE g.id=${game} AND status='finished'`;
    assert.deepEqual(result, { points: 120, draw: result.draw, moves: 40, cards: 40, settlements: 1,
      commissions: 1, outcomes: 1, debits: 4, payments: result.draw ? 4 : 2, fee: result.draw ? 0 : 8, receipts: 4 });
    return { injectedAfterFirstPosting: inject, unchangedTables: 12, unchangedDeadline: true,
      concurrentRetries: 2, acceptedRetries: 1, laterRetryDenied: true, ...result };
  };
};
