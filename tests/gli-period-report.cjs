'use strict'
// Local audit of synthetic beta credits. Only aggregate values leave PostgreSQL.
// The caller must use the dedicated native fixture in isolated-postgres.cjs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

function micros(value) {
  const parsed = typeof value==='string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(value)
  const ms = parsed && Date.parse(parsed[1]+'Z')
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19)!==parsed[1]) throw Error('INVALID_UTC')
  return BigInt(ms)*1000n + BigInt((parsed[2]||'').padEnd(6,'0'))
}

function validate({from,to}) {
  if (micros(from)>=micros(to)) throw Error('INVALID_INTERVAL')
}

// Keep exact amounts as decimal strings in JSON, including values above the
// JavaScript safe integer range. The ledger contains signed amounts.
const money = n => {
  const abs = n<0n ? -n : n
  return (n<0n ? '-' : '') + (abs/100n) + '.' + String(abs%100n).padStart(2,'0')
}
const cents = text => BigInt(text)

async function windowReport(tx,{from,to}) {
  // Reconstruct opening and closing balances from recorded movement times.
  // Independently rewind each observed wallet by its post-period movements.
  const [b] = await tx`
    with bounds as (
      select ${from}::text::timestamptz as lo,${to}::text::timestamptz as hi
    ), by_wallet as (
      select w.id,w.balance,
        coalesce(sum(t.amount) filter(where t.created_at<lo),0) as opening,
        coalesce(sum(t.amount) filter(where t.created_at<hi),0) as closing,
        coalesce(sum(t.amount) filter(where t.created_at>=hi),0) as subsequent,
        count(*) filter(where t.created_at>=lo and t.created_at<hi) as postings
      from public.wallets w cross join bounds left join public.transactions t on t.wallet_id=w.id
      group by w.id
    ), compared as (
      select *,balance-subsequent-closing as discrepancy from by_wallet
    )
    select count(*)::int as wallets,count(*) filter(where postings>0)::int as active,
      count(*) filter(where discrepancy<>0)::int as mismatched,
      (sum(opening)*100)::numeric(38,0)::text as opening,
      (sum(closing)*100)::numeric(38,0)::text as closing,
      (sum(balance-subsequent)*100)::numeric(38,0)::text as rewound,
      (sum(discrepancy)*100)::numeric(38,0)::text as difference,
      (sum(abs(discrepancy))*100)::numeric(38,0)::text as absolute
    from compared`
  const rows = await tx`
    select type::text as kind,count(*)::int as n,(sum(amount)*100)::numeric(38,0)::text as units
    from public.transactions
    where created_at>=${from}::text::timestamptz and created_at<${to}::text::timestamptz
    group by type`
  const totals = {}
  let net=0n, count=0
  for (const kind of ['bonus','deposit','bet','refund','win']) {
    const row = rows.find(r=>r.kind===kind)
    const units = cents(row?.units??'0')
    totals[kind] = {count:row?.n??0,amount:money(units)}
    net += units
    count += totals[kind].count
  }
  assert.equal(cents(b.opening)+net,cents(b.closing))

  // A stake can cross the cutoff. Net player debits still held in tables
  // exclude both player returns and house fees. Count each table fee once.
  const [g] = await tx`
    with bounds as (select ${from}::text::timestamptz as lo,${to}::text::timestamptz as hi),
    pot as (
      select created_at,-amount as change,false as fee from public.transactions where type in ('bet','win','refund')
      union all select created_at,-amount,true from public.house_revenue
    )
    select (coalesce(sum(change) filter(where created_at<lo),0)*100)::numeric(38,0)::text as opening,
      (coalesce(sum(change) filter(where created_at<hi),0)*100)::numeric(38,0)::text as closing,
      (coalesce(sum(-change) filter(where fee and created_at>=lo and created_at<hi),0)*100)::numeric(38,0)::text as fees,
      (select count(*)::int from public.game_receipts r join private.game_effects e using(game_id)
        cross join bounds where e.processed_at>=lo and e.processed_at<hi) as receipts,
      (select count(*)::int from public.game_receipts,bounds where recorded_at>=lo and recorded_at<hi) as issued,
      (select count(*)::int from private.game_effects,bounds where processed_at>=lo and processed_at<hi) as settled
    from pot cross join bounds`
  return {
    fromInclusive:from,toExclusive:to,wallets:b.wallets,activeWallets:b.active,
    entries:count,totals,opening:money(cents(b.opening)),net:money(net),closing:money(cents(b.closing)),
    closingFromWallets:money(cents(b.rewound)),walletsWithDifferences:b.mismatched,
    signedDifference:money(cents(b.difference)),absoluteDifference:money(cents(b.absolute)),
    pendingAtStart:money(cents(g.opening)),pendingAtEnd:money(cents(g.closing)),
    tableFees:money(cents(g.fees)),settlements:g.settled,receipts:g.receipts,receiptIssuances:g.issued,
  }
}

async function report(sql,windows,afterSnapshot) {
  assert(Array.isArray(windows) && windows.length>0)
  windows.forEach(validate)
  const hosts = [sql.options.host].flat()
  assert(hosts.length && hosts.every(h=>h==='127.0.0.1') && !sql.options.path)
  return sql.begin('isolation level repeatable read read only',async tx=>{
    const [context] = await tx`select current_setting('data_directory') as dir,
      current_setting('transaction_isolation') as isolation,current_setting('transaction_read_only') as readonly,
      current_setting('server_version_num')::int as version,
      to_char(transaction_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as observed,
      (select count(*)::int from public.transactions) as postings`
    const directory = fs.realpathSync(context.dir)
    const parent = path.dirname(directory)
    assert(path.dirname(parent)===fs.realpathSync(os.tmpdir()) && /^sueca-pg-[\da-zA-Z]{6}$/.test(path.basename(parent))
      && path.basename(directory)==='data')
    assert(context.isolation==='repeatable read' && context.readonly==='on')
    if (windows.some(w=>micros(w.to)>micros(context.observed))) throw Error('OPEN_INTERVAL')
    // Test hook issues a separate commit through a second connection.
    if (afterSnapshot) await afterSnapshot()
    const [scope] = await tx`select
      (select count(*)::int from auth.users) as accounts,
      (select count(*)::int from public.wallets w join auth.users u on u.id=w.user_id
        where w.currency='MZN' and w.ledger_mode='beta' and u.email like '%@example.invalid') as synthetic,
      (select count(*)::int from public.wallets) as wallets,
      (select count(*)::int from public.withdrawals) as withdrawals,
      (select count(*)::int from public.transactions) as postings,
      (select count(*)::int from public.transactions where ledger_mode<>'beta' or created_at is null
        or not isfinite(created_at) or amount::text in ('NaN','Infinity','-Infinity')
        or type not in ('bet','win','bonus','refund','deposit')
        or case when type='bet' then amount>=0 else amount<=0 end
        or (type in ('bet','win','refund') and reference_id is null)) as invalid,
      (select count(*)::int from public.house_revenue where created_at is null or not isfinite(created_at)
        or game_id is null or amount<0 or amount::text in ('NaN','Infinity','-Infinity')) as bad_fees`
    assert(scope.accounts>0 && scope.accounts===scope.wallets && scope.synthetic===scope.wallets)
    assert(!scope.withdrawals && !scope.invalid && !scope.bad_fees && context.postings===scope.postings)

    // Independent full-snapshot control. Open tables hold one stake per seat,
    // closed and cancelled tables hold none. Cancelled waiting tables are deleted.
    const [controls] = await tx`
      with funds as (
        select reference_id as game_id,-amount as change from public.transactions where type in ('bet','win','refund')
        union all select game_id,-amount from public.house_revenue
      ), actual as (
        select game_id,sum(change) as pending from funds group by game_id
      ), expected as (
        select g.id as game_id,case when g.status in ('waiting','playing') then g.stake*count(p.user_id) else 0 end as pending
        from public.games g left join public.game_players p on p.game_id=g.id group by g.id
      )
      select count(*)::int as unbalanced from actual full join expected using(game_id)
        where coalesce(actual.pending,0)<>coalesce(expected.pending,0)`
    // Validate the four individual receipts at their settlement, not by
    // multiplying a table-level fee by the number of participants.
    const [receipts] = await tx`
      with seats as (
        select g.id as game_id,p.user_id,w.id as wallet_id,e.processed_at
        from public.games g join public.game_players p on p.game_id=g.id
        join public.wallets w on w.user_id=p.user_id
        left join private.game_effects e on e.game_id=g.id where g.status='finished'
      )
      select count(*)::int as mismatches
      from seats s full join public.game_receipts r using(game_id,user_id)
      where s.processed_at is null or r.game_id is null or r.recorded_at<s.processed_at
        or r.received<>coalesce((select sum(amount) from public.transactions
          where wallet_id=s.wallet_id and reference_id=s.game_id and type in ('win','refund')
          and created_at=s.processed_at),0)
        or r.table_fee<>coalesce((select sum(amount) from public.house_revenue where game_id=s.game_id),0)
        or r.balance_after<>coalesce((select sum(amount) from public.transactions
          where wallet_id=s.wallet_id and created_at<=s.processed_at),0)`
    const periods = []
    for (const window of windows) periods.push(await windowReport(tx,window))
    const balanced = !controls.unbalanced && !receipts.mismatches && periods.every(p=>!p.walletsWithDifferences &&
      p.receipts===4*p.settlements && !p.pendingAtStart.startsWith('-') && !p.pendingAtEnd.startsWith('-'))
    return {
      status:balanced?'RECONCILED':'DIVERGENT',unit:'demo credits',interval:'[from,to)',
      target:'temporary-native-postgresql',synthetic:true,
      snapshot:{atUtc:context.observed,isolation:context.isolation,readOnly:true,postgresVersion:context.version,
        ledgerEntries:context.postings,unbalancedTables:controls.unbalanced,receiptDiscrepancies:receipts.mismatches},
      periods,
    }
  })
}

module.exports = {report,validate,micros}
