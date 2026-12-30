-- Aggregate readiness only. A single MVCC snapshot. No identifiers, amounts,
-- document records, transaction details, game contents or session data exported.
WITH movements AS (
  SELECT wallet_id,sum(amount) AS net FROM public.transactions GROUP BY wallet_id
), balances AS (
  SELECT count(*)::int AS wallets_checked,
    count(*) FILTER(WHERE w.balance IS DISTINCT FROM coalesce(m.net,0))::int AS mismatches,
    count(*) FILTER(WHERE w.balance<0 OR w.balance IS NULL)::int AS invalid_balances,
    count(*) FILTER(WHERE w.ledger_mode IS DISTINCT FROM 'beta')::int AS other_wallet_modes
  FROM public.wallets w LEFT JOIN movements m ON m.wallet_id=w.id
), activity AS (
  SELECT count(*) FILTER(WHERE status IN ('waiting','playing'))::int AS active,
    count(*) FILTER(WHERE status='finished' AND (score_a+score_b) IS DISTINCT FROM 120)::int AS points_to_review
  FROM public.games
)
SELECT clock_timestamp() AS checked_at,b.*,a.*,
  (SELECT count(*)::int FROM movements m LEFT JOIN public.wallets w ON m.wallet_id=w.id
    WHERE w.id IS NULL) AS missing_wallets,
  (SELECT count(*)::int FROM public.game_receipts r WHERE NOT EXISTS (
    SELECT 1 FROM public.game_players p WHERE p.game_id=r.game_id AND p.user_id=r.user_id
  )) AS unmatched_receipts
FROM balances b CROSS JOIN activity a;
