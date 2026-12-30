/* Isolated PostgreSQL engine tests. Run: node tests/database-security.cjs
 * Requires @electric-sql/pglite, or set PGLITE_MODULE to its absolute module path.
 * Auth, grants and publication are Supabase shims. No network/database credentials used.
 */
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const db = new PGlite();
let assertions = 0;
const check = (condition, message) => { assert.ok(condition, message); assertions++; };
async function run(sql) { return db.query(sql); }
async function deny(sql, message) {
  let denied = false;
  try { await run(sql); } catch { denied = true; }
  check(denied, message);
}
async function asUser(id, role='authenticated') {
  await db.exec(`RESET ROLE; SET ROLE ${role}; SELECT set_config('request.jwt.claim.sub','${id || ''}',false); SELECT set_config('request.jwt.claim.role','${role}',false);`);
}
async function owner() { await db.exec('RESET ROLE'); }
const uid = n => `10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function main() {
  const { installGameSchema } = require('./database-schema.cjs');
  await installGameSchema(sql => db.exec(sql), { pglite: true });
  const decks=(await run(`SELECT private.secure_sueca_deck() deck FROM generate_series(1,200)`)).rows.map(r=>r.deck);
  check(decks.every(d=>d.length===40 && new Set(d).size===40),'secure shuffle preserves all 40 unique cards');
  check(new Set(decks.map(d=>d.join(','))).size===200,'secure shuffle generates distinct permutations (smoke test, not certification)');
  // Force 255 first: the first draw (n=40) MUST reject it. All following zeroes are valid.
  await db.exec(`CREATE OR REPLACE FUNCTION extensions.gen_random_bytes(n integer) RETURNS bytea LANGUAGE plpgsql VOLATILE AS $$
    BEGIN
      IF current_setting('test.rng_first',true)='yes' THEN
        PERFORM set_config('test.rng_first','no',false); RETURN decode('ff','hex');
      END IF;
      RETURN decode('00','hex');
    END $$; SELECT set_config('test.rng_first','yes',false);`);
  const rejection=(await run(`SELECT private.secure_sueca_deck() deck`)).rows[0].deck;
  check(rejection[39]==='hearts-2','shuffle rejects biased tail instead of modulo mapping 255');
  await db.exec(`CREATE OR REPLACE FUNCTION extensions.gen_random_bytes(n integer) RETURNS bytea LANGUAGE sql VOLATILE AS $$
    SELECT decode(replace(gen_random_uuid()::text,'-',''),'hex') $$;`);
  console.log('PASS migrations 106/107/108 and support status apply to isolated PostgreSQL');
  await deny(`INSERT INTO auth.users VALUES ('${uid(9)}','minor@example.invalid','{"birth_date":"2020-01-01"}',now())`,'minor via auth API rejected');
  for(let n=1;n<=5;n++) {
    await run(`INSERT INTO auth.users VALUES ('${uid(n)}','test${n}@example.invalid','{"birth_date":"1990-01-01","full_name":"Test ${n}"}',${n===5?'NULL':'now()'})`);
  }
  check((await run(`SELECT balance FROM wallets WHERE user_id='${uid(1)}'`)).rows[0].balance==='100.00','welcome credited');
  await run(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${uid(1)}'`);
  check((await run(`SELECT balance FROM wallets WHERE user_id='${uid(1)}'`)).rows[0].balance==='100.00','welcome retry does not overwrite or duplicate');
  check((await run(`SELECT balance FROM wallets WHERE user_id='${uid(5)}'`)).rows[0].balance==='0.00','no welcome before activation');
  await run(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${uid(5)}'`);
  check((await run(`SELECT balance FROM wallets WHERE user_id='${uid(5)}'`)).rows[0].balance==='100.00','welcome after confirmation');
  await asUser(null,'anon');
  await deny(`SELECT public.process_deposit('${uid(1)}',50)`,'anonymous deposit denied');
  await deny(`SELECT * FROM wallets`,'anonymous ledger denied');
  await asUser(uid(1));
  const temporary=(await run(`SELECT process_create_game('${uid(1)}',10) result`)).rows[0].result.game_id;
  await asUser(uid(2)); await run(`SELECT process_join_game('${uid(2)}','${temporary}',NULL)`);
  await run(`SELECT process_leave_game('${uid(2)}','${temporary}')`);
  await deny(`SELECT process_leave_game('${uid(2)}','${temporary}')`,'duplicate leave refused');
  await asUser(uid(1)); await run(`SELECT process_cancel_game('${uid(1)}','${temporary}')`);
  check((await run(`SELECT balance FROM wallets WHERE user_id='${uid(1)}'`)).rows[0].balance==='100.00','cancel refunds exactly once');
  await deny(`SELECT process_cancel_game('${uid(1)}','${temporary}')`,'duplicate cancel refused');
  await deny(`SELECT public.process_deposit('${uid(2)}',50)`,'foreign deposit denied');
  await deny(`UPDATE profiles SET role='admin' WHERE id='${uid(1)}'`,'self-promotion denied');
  await deny(`UPDATE profiles SET birth_date='1980-01-01' WHERE id='${uid(1)}'`,'eligibility editing denied');
  check((await run(`SELECT email FROM profiles WHERE id='${uid(2)}'`)).rows.length===0,'foreign PII hidden');
  check((await run(`SELECT * FROM public_profiles`)).rows.length===5,'directory available');
  await deny(`SELECT email FROM public_profiles`,'directory has no email');
  await run(`UPDATE profiles SET username='newnick' WHERE id='${uid(1)}'`);
  await deny(`SELECT public.process_deposit('${uid(1)}','NaN'::numeric)`,'NaN denied');
  await deny(`SELECT public.process_withdrawal('${uid(1)}',250,'phone')`,'withdrawal disabled');
  await deny(`SELECT public.apply_bonus('${uid(1)}',gen_random_uuid(),100)`,'arbitrary bonus denied');
  await deny(`SELECT public.increment_user_metrics('${uid(1)}',0,0,0,100,0,0)`,'forged metrics denied');
  const game = (await run(`SELECT public.process_create_game('${uid(1)}',50) result`)).rows[0].result.game_id;
  await deny(`SELECT public.process_join_game('${uid(2)}','${game}',NULL)`,'foreign join denied');
  for(let n=2;n<=4;n++) { await asUser(uid(n)); await run(`SELECT public.process_join_game('${uid(n)}','${game}',NULL)`); }
  await asUser(uid(5)); await deny(`SELECT process_join_game('${uid(5)}','${game}',NULL)`,'fifth player refused');
  await owner();
  check((await run(`SELECT count(DISTINCT c) n FROM game_players gp CROSS JOIN LATERAL jsonb_array_elements_text(hand) c WHERE game_id='${game}'`)).rows[0].n===40,'exactly 40 distinct cards dealt');
  await deny(`SELECT public.deal_cards_for_game('${game}')`,'second deal rejected internally');
  await asUser(uid(1));
  await deny(`SELECT public.deal_cards_for_game('${game}')`,'client deal denied');
  await deny(`SELECT public.process_game_end('${game}',120,0)`,'client settlement denied');
  await deny(`SELECT public.process_play_card('${game}','hearts-A','${uid(2)}')`,'foreign play denied');
  const snapshot = (await run(`SELECT public.get_table_state('${game}') result`)).rows[0].result;
  check(snapshot.players.filter(p=>p.hand.length>0).length===1,'snapshot reveals own hand only');
  check(snapshot.players.every(p=>p.card_count===10),'snapshot public counts');
  check(Boolean(snapshot.game.trump_card && snapshot.game.turn_deadline),'snapshot trump/deadline');
  check(Number.isFinite(Date.parse(snapshot.game.server_now)),'snapshot includes database clock');
  const message=(await run(`SELECT send_game_message('${game}','Olá mesa','${uid(91)}') id`)).rows[0].id;
  check((await run(`SELECT send_game_message('${game}','Olá mesa','${uid(91)}') id`)).rows[0].id===message,'chat retry is idempotent');
  const history=(await run(`SELECT * FROM game_messages WHERE game_id='${game}'`)).rows;
  check(history.length===1 && history[0].author_id===uid(1) && history[0].text==='Olá mesa','participant can read persisted authoritative message');
  check(history[0].sender===(await run(`SELECT username FROM profiles WHERE id='${uid(1)}'`)).rows[0].username,'sender label comes from server profile');
  await deny(`SELECT send_game_message('${game}','spam','${uid(92)}')`,'rapid chat denied');
  await deny(`SELECT send_game_message('${game}',repeat('a',501),'${uid(93)}')`,'oversized chat denied');
  await deny(`SELECT send_game_message('${game}','  ','${uid(93)}')`,'empty chat denied');
  await deny(`INSERT INTO game_messages(game_id,author_id,request_id,sender,text) VALUES('${game}','${uid(2)}','${uid(93)}','Admin','forged')`,'direct forged author denied');
  await deny(`UPDATE game_messages SET text='altered' WHERE id='${message}'`,'chat editing denied');
  await deny(`DELETE FROM game_messages WHERE id='${message}'`,'chat deletion denied');
  await asUser(uid(2));
  check((await run(`SELECT * FROM game_messages WHERE game_id='${game}'`)).rows.length===1,'other participant receives history');
  await asUser(uid(5));
  check((await run(`SELECT * FROM game_messages WHERE game_id='${game}'`)).rows.length===0,'outsider cannot read chat');
  await deny(`SELECT send_game_message('${game}','intrusion','${uid(94)}')`,'outsider chat denied');
  await asUser(null,'anon');
  await deny(`SELECT * FROM game_messages`,'anonymous history denied');
  await deny(`SELECT send_game_message('${game}','intrusion','${uid(95)}')`,'anonymous chat denied');
  await owner(); await run(`UPDATE profiles SET is_banned=true WHERE id='${uid(2)}'`);
  await asUser(uid(2));
  check((await run(`SELECT * FROM game_messages WHERE game_id='${game}'`)).rows.length===0,'banned participant cannot read chat');
  await deny(`SELECT send_game_message('${game}','intrusion','${uid(96)}')`,'banned participant chat denied');
  await owner(); await run(`UPDATE profiles SET is_banned=false WHERE id='${uid(2)}'`);
  await run(`UPDATE game_messages SET created_at=clock_timestamp()-interval '61 seconds'`);
  await run(`INSERT INTO game_messages(game_id,author_id,request_id,sender,text,created_at)
    SELECT '${game}','${uid(1)}',gen_random_uuid(),'Test','fixture',clock_timestamp()-interval '3 seconds' FROM generate_series(1,20)`);
  await asUser(uid(1));
  await deny(`SELECT send_game_message('${game}','minute flood','${uid(98)}')`,'per-minute chat cap denied after cooldown');
  await owner(); await run(`DELETE FROM game_messages WHERE text='fixture'`);
  await asUser(uid(1));
  await run(`SELECT send_game_message('${game}','após espera','${uid(97)}')`);
  check((await run(`SELECT count(*) n FROM game_messages WHERE game_id='${game}'`)).rows[0].n===2,'chat resumes after rate window');

  const early=(await run(`SELECT public.process_turn_timeout('${game}') result`)).rows[0].result;
  check(Boolean(early.error),'early timeout refused');
  await owner(); await run(`UPDATE games SET turn_started_at=now()-interval '31 seconds' WHERE id='${game}'`);
  const expiredPlayer=(await run(`SELECT gp.user_id,gp.hand->>0 card,g.turn_started_at FROM games g JOIN game_players gp ON gp.game_id=g.id AND gp.position=g.current_turn WHERE g.id='${game}'`)).rows[0];
  const beforeLate=(await run(`SELECT (SELECT count(*) FROM game_moves WHERE game_id='${game}') moves,(SELECT jsonb_agg(hand ORDER BY position) FROM game_players WHERE game_id='${game}') hands`)).rows[0];
  await asUser(expiredPlayer.user_id);
  check((await run(`SELECT process_play_card('${game}','${expiredPlayer.card}','${expiredPlayer.user_id}') result`)).rows[0].result.error.includes('Tempo esgotado'),'late manual move refused after server deadline');
  await owner();
  check(JSON.stringify((await run(`SELECT (SELECT count(*) FROM game_moves WHERE game_id='${game}') moves,(SELECT jsonb_agg(hand ORDER BY position) FROM game_players WHERE game_id='${game}') hands`)).rows[0])===JSON.stringify(beforeLate),'late move leaves all hands and moves unchanged');
  check(new Date((await run(`SELECT turn_started_at FROM games WHERE id='${game}'`)).rows[0].turn_started_at).getTime()===new Date(expiredPlayer.turn_started_at).getTime(),'late retry cannot reset turn clock');
  await asUser(uid(1));
  check(!(await run(`SELECT process_turn_timeout('${game}') result`)).rows[0].result.error,'participant can recover expired other turn');
  check(Boolean((await run(`SELECT process_turn_timeout('${game}') result`)).rows[0].result.error),'duplicate timeout cannot play next turn early');
  await asUser(uid(5));
  await deny(`SELECT public.process_turn_timeout('${game}')`,'outsider timeout denied');
  await asUser(uid(1));
  await owner();
  await run(`UPDATE profiles SET is_banned=true WHERE id='${uid(5)}'`);
  await asUser(uid(5));
  await deny(`SELECT public.process_create_game('${uid(5)}',50)`,'banned create denied');
  // Play a complete game through the actual SQL rule engine, no fabricated score.
  for(let turn=1;turn<40;turn++) {
    await owner(); await run(`UPDATE games SET turn_started_at=now()-interval '31 seconds' WHERE id='${game}'`);
    await asUser(null,'service_role');
    const result=(await run(`SELECT public.process_turn_timeout('${game}') result`)).rows[0].result;
    check(!result.error,`valid timeout turn ${turn+1}`);
  }
  await owner();
  const finished=(await run(`SELECT * FROM games WHERE id='${game}'`)).rows[0];
  check(finished.status==='finished' && finished.score_a+finished.score_b===120,'complete valid game sums 120');
  check((await run(`SELECT count(*) n FROM private.game_effects WHERE game_id='${game}'`)).rows[0].n===1,'effects committed once');
  const balances=JSON.stringify((await run('SELECT user_id,balance FROM wallets ORDER BY user_id')).rows);
  await run(`SELECT public.process_game_end('${game}',${finished.score_a},${finished.score_b})`);
  check(JSON.stringify((await run('SELECT user_id,balance FROM wallets ORDER BY user_id')).rows)===balances,'settlement retry idempotent');
  // Targeted draw settlement fixture. The full-game loop above tests actual play rules;
  // this fixture independently tests the 60/60 accounting branch and actual fee source.
  const draw=(await run(`INSERT INTO games(status,stake,host_id) VALUES('playing',50,'${uid(1)}') RETURNING id`)).rows[0].id;
  for(let n=1;n<=4;n++) {
    await run(`INSERT INTO game_players(game_id,user_id,position,team) VALUES('${draw}','${uid(n)}',${n-1},'${n%2?'A':'B'}')`);
    await run(`UPDATE wallets SET balance=balance-50 WHERE user_id='${uid(n)}'`);
  }
  await run(`INSERT INTO game_moves(game_id,player_id,card,round_number,trick_number)
    SELECT '${draw}','${uid(1)}',s||'-'||r,1,1 FROM unnest(ARRAY['hearts','diamonds','clubs','spades'])s CROSS JOIN unnest(ARRAY['2','3','4','5','6','Q','J','K','7','A'])r`);
  const affiliate=(await run(`INSERT INTO affiliates(user_id,status) VALUES('${uid(5)}','approved') RETURNING id`)).rows[0].id;
  await run(`INSERT INTO affiliate_referrals(affiliate_id,referred_user_id) VALUES('${affiliate}','${uid(1)}')`);
  await run(`SELECT process_game_end('${draw}',60,60)`);
  check((await run(`SELECT count(*) n FROM affiliate_commissions WHERE source_id='${draw}'`)).rows[0].n===0,'draw no affiliate commission');
  check((await run(`SELECT coalesce(sum(amount),0) amount FROM house_revenue WHERE game_id='${draw}'`)).rows[0].amount==='0','draw no rake');
  check((await run(`SELECT count(*) n FROM transactions WHERE reference_id='${draw}' AND type='refund'`)).rows[0].n===4,'draw four refunds');
  const drawBalances=JSON.stringify((await run('SELECT user_id,balance FROM wallets ORDER BY user_id')).rows);
  await run(`SELECT process_game_end('${draw}',60,60);`);
  await run(`SELECT process_affiliate_commission('${draw}',100000)`);
  check(JSON.stringify((await run('SELECT user_id,balance FROM wallets ORDER BY user_id')).rows)===drawBalances,'draw duplicate no credit');
  check((await run(`SELECT count(*) n FROM affiliate_commissions WHERE source_id='${draw}'`)).rows[0].n===0,'caller fee cannot fabricate commission');
  await run(`UPDATE private.app_config SET mode='paused'`);
  await asUser(uid(1)); await deny(`SELECT public.process_deposit('${uid(1)}',50)`,'paused mode refuses simulation');
  await owner();
  const msg=(await run(`INSERT INTO global_messages(user_id,content) VALUES('${uid(1)}','Olá') RETURNING id`)).rows[0].id;
  await asUser(null,'service_role');
  check(Boolean((await run(`SELECT claim_community_message('${msg}') result`)).rows[0].result),'webhook claim');
  check((await run(`SELECT claim_community_message('${msg}') result`)).rows[0].result===null,'webhook dedup');
  await owner();
  for(let n=0;n<3;n++) {
    const next=(await run(`INSERT INTO global_messages(user_id,content) VALUES('${uid(1)}','Test') RETURNING id`)).rows[0].id;
    const claim=(await run(`SELECT claim_community_message('${next}') result`)).rows[0].result;
    check(n<2 ? Boolean(claim) : claim===null,'webhook per-sender request cap');
  }
  await asUser(uid(1));
  const ticket=(await run(`SELECT create_support_ticket('Ajuda','Como jogar?') id`)).rows[0].id;
  check((await run(`SELECT count(*) n FROM live_messages WHERE conversation_id='${ticket}'`)).rows[0].n===1,'ticket first message atomic');
  await deny(`INSERT INTO live_messages(conversation_id,sender_id,is_bot,message) VALUES('${ticket}','${uid(1)}',true,'forged')`,'forged support bot denied');
  await deny(`UPDATE live_messages SET message='changed' WHERE conversation_id='${ticket}'`,'support edits denied');
  await deny(`DELETE FROM live_messages WHERE conversation_id='${ticket}'`,'support deletion denied');
  await asUser(uid(2));
  check((await run(`SELECT * FROM live_conversations WHERE id='${ticket}'`)).rows.length===0,'other support ticket hidden');
  check((await run(`SELECT * FROM live_messages WHERE conversation_id='${ticket}'`)).rows.length===0,'other support messages hidden');
  await deny(`SELECT append_support_message('${ticket}','Intrusão')`,'other support append denied');
  await asUser(uid(1));
  await run(`SELECT append_support_message('${ticket}','Falar com pessoa')`);
  check((await run(`SELECT status FROM live_conversations WHERE id='${ticket}'`)).rows[0].status==='waiting_agent','followup goes to human queue');
  await owner();
  await run(`UPDATE profiles SET role='admin' WHERE id='${uid(4)}'`);
  await run(`UPDATE live_conversations SET agent_id='${uid(4)}' WHERE id='${ticket}'`);
  await asUser(uid(4));
  await run(`SELECT append_support_message('${ticket}','Vamos ajudar')`);
  await run(`SELECT resolve_support_ticket('${ticket}')`);
  check((await run(`SELECT status FROM live_conversations WHERE id='${ticket}'`)).rows[0].status==='resolved','assigned admin resolves ticket');
  await run(`SELECT append_support_message('${ticket}','Follow-up after resolution')`);
  check((await run(`SELECT status,resolved_at FROM live_conversations WHERE id='${ticket}'`)).rows[0].status==='active','admin reply reopens resolved ticket');
  for (const state of ['resolved','waiting_agent','active','resolved']) {
    await run(`SELECT set_support_ticket_status('${ticket}','${state}')`);
    const row=(await run(`SELECT status,resolved_at FROM live_conversations WHERE id='${ticket}'`)).rows[0];
    check(row.status===state && (state==='resolved' ? row.resolved_at!==null : row.resolved_at===null),'status transitions and resolution timestamp');
  }
  const before=(await run(`SELECT count(*) n FROM live_messages WHERE conversation_id='${ticket}'`)).rows[0].n;
  await run(`SELECT set_support_ticket_status('${ticket}','resolved')`);
  check((await run(`SELECT count(*) n FROM live_messages WHERE conversation_id='${ticket}'`)).rows[0].n===before,'same status is idempotent');
  await deny(`SELECT set_support_ticket_status('${ticket}','closed')`,'unsupported status denied');
  await asUser(uid(1));
  await deny(`SELECT set_support_ticket_status('${ticket}','active')`,'user status mutation denied');
  await asUser(null,'anon');
  await deny(`SELECT set_support_ticket_status('${ticket}','active')`,'anonymous status mutation denied');
  await owner(); await run(`UPDATE profiles SET role='admin' WHERE id='${uid(3)}'`);
  await asUser(uid(3));
  await deny(`SELECT set_support_ticket_status('${ticket}','active')`,'other assigned agent cannot take over');
  await deny(`SELECT append_support_message('${ticket}','Takeover')`,'other assigned agent cannot reply');
  await owner(); await run(`UPDATE profiles SET role='user' WHERE id='${uid(3)}'`);
  await asUser(uid(1)); await run(`SELECT append_support_message('${ticket}','Preciso de revisão')`);
  check((await run(`SELECT status FROM live_conversations WHERE id='${ticket}'`)).rows[0].status==='waiting_agent','user reopens resolved ticket');
  await owner();
  const unassigned=(await run(`INSERT INTO live_conversations(user_id,status,subject,resolved_at) VALUES('${uid(1)}','closed','Unassigned',now()) RETURNING id`)).rows[0].id;
  await asUser(uid(4));
  await run(`SELECT append_support_message('${unassigned}','Continue support')`);
  const reopened=(await run(`SELECT status,agent_id,resolved_at FROM live_conversations WHERE id='${unassigned}'`)).rows[0];
  check(reopened.status==='active' && reopened.agent_id===uid(4) && reopened.resolved_at===null,'reply to unassigned closed ticket claims it and clears resolution');
  await owner(); await run(`UPDATE profiles SET is_banned=true WHERE id='${uid(4)}'`);
  await asUser(uid(4));
  await deny(`SELECT set_support_ticket_status('${ticket}','resolved')`,'banned admin status denied');
  await deny(`SELECT append_support_message('${ticket}','Banned')`,'banned admin reply denied');
  await owner(); await run(`UPDATE profiles SET is_banned=false WHERE id='${uid(4)}'`);
  const legacy=(await run(`INSERT INTO support_tickets(user_id,subject) VALUES('${uid(1)}','Legacy') RETURNING id`)).rows[0].id;
  await run(`INSERT INTO support_messages(ticket_id,sender_id,message) VALUES('${legacy}','${uid(1)}','Private')`);
  await asUser(uid(2));
  check((await run(`SELECT * FROM support_tickets WHERE id='${legacy}'`)).rows.length===0,'legacy support private');
  check((await run(`SELECT * FROM support_messages WHERE ticket_id='${legacy}'`)).rows.length===0,'legacy message private');
  await asUser(null,'anon');
  await deny(`SELECT create_support_ticket('Test','Help')`, 'anonymous support denied');
  await asUser(uid(1));
  await deny(`SELECT create_support_ticket('','bad')`, 'invalid ticket rejected');
  check((await run(`SELECT * FROM support_messages WHERE ticket_id='${legacy}'`)).rows.length===1,'legacy own history readable');
  await deny(`DELETE FROM support_tickets WHERE id='${legacy}'`,'legacy writes denied');
  await owner();
  await run('UPDATE wallets SET balance=balance+1000');
  // Fractional stake fixture verifies exact accounting, independent from card engine.
  for (const stake of [50.01,50.02,50.03,50.04,50.05]) {
    const fractional=(await run(`INSERT INTO games(status,stake,host_id) VALUES('playing',${stake},'${uid(1)}') RETURNING id`)).rows[0].id;
    for (let n=1;n<=4;n++) {
      await run(`INSERT INTO game_players(game_id,user_id,position,team) VALUES('${fractional}','${uid(n)}',${n-1},'${n%2?'A':'B'}')`);
      await run(`UPDATE wallets SET balance=balance-${stake} WHERE user_id='${uid(n)}'`);
    }
    await run(`INSERT INTO game_moves(game_id,player_id,card,round_number,trick_number)
      SELECT '${fractional}','${uid(1)}',s||'-'||r,1,1 FROM unnest(ARRAY['hearts','diamonds','clubs','spades'])s CROSS JOIN unnest(ARRAY['2','3','4','5','6','Q','J','K','7','A'])r`);
    await run(`SELECT process_game_end('${fractional}',80,40)`);
    const total=(await run(`SELECT (SELECT sum(amount) FROM transactions WHERE reference_id='${fractional}' AND type='win') + (SELECT sum(amount) FROM house_revenue WHERE game_id='${fractional}') amount`)).rows[0].amount;
    check(Math.round(Number(total)*100) === Math.round(stake*4*100), `stake ${stake} exact pot conservation`);
  }
  const banner=(await run(`INSERT INTO banners(title) VALUES('Test') RETURNING id`)).rows[0].id;
  check((await run(`SELECT template FROM banners WHERE id='${banner}'`)).rows[0].template==='image','legacy image default preserved');
  await deny(`INSERT INTO banners(title,template) VALUES('','classic')`,'structured title required');
  await deny(`INSERT INTO banners(title,template,link_url) VALUES('Test','classic','/dashboard')`,'button label required with destination');
  await deny(`INSERT INTO banners(title,template,description) VALUES('Test','classic',repeat('a',501))`,'description length enforced');
  await deny(`INSERT INTO banners(title,template) VALUES('Test','unknown')`,'unknown template rejected');
  await asUser(uid(1));
  await deny(`INSERT INTO banners(title,template) VALUES('Forged','classic')`,'player cannot create banner');
  check((await run(`UPDATE banners SET title='Forged' WHERE id='${banner}' RETURNING id`)).rows.length===0,'player cannot edit banner');
  check((await run(`SELECT record_banner_click('${banner}') result`)).rows[0].result,'banner click recorded');
  await deny(`INSERT INTO banner_clicks(banner_id,user_id) VALUES('${banner}','${uid(2)}')`,'forged banner click denied');
  await owner();
  check((await run(`SELECT clicks FROM banners WHERE id='${banner}'`)).rows[0].clicks===1,'banner counter atomic');
  await run(`UPDATE private.app_config SET mode='beta'`);
  const manualBonus=(await run(`INSERT INTO bonuses(name,type,amount) VALUES('Manual test','vip_reward',10) RETURNING id`)).rows[0].id;
  await asUser(uid(4));
  const campaign=(await run(`INSERT INTO banners(title,template,link_url,cta_label) VALUES('Novidades','classic','/dashboard/play','Jogar') RETURNING id`)).rows[0].id;
  check((await run(`UPDATE banners SET template='informational',title='Informação' WHERE id='${campaign}' RETURNING id`)).rows.length===1,'admin creates and edits responsive banner');
  check((await run(`DELETE FROM banners WHERE id='${campaign}' RETURNING id`)).rows.length===1,'admin deletes banner');
  const applied=(await run(`SELECT admin_apply_bonus('${uid(1)}','${manualBonus}') result`)).rows[0].result;
  check(!applied.error,'admin bonus two-argument contract succeeds');
  await run(`INSERT INTO storage.objects(bucket_id,name) VALUES('banners','valid.png')`);
  await deny(`INSERT INTO storage.objects(bucket_id,name) VALUES('private','forbidden.png')`,'admin banner storage retains bucket restriction');
  await owner();
  await run(`UPDATE profiles SET is_banned=true WHERE id='${uid(4)}'`);
  await asUser(uid(4));
  check((await run('SELECT is_admin() allowed')).rows[0].allowed===false,'banned admin not authorized');
  check((await run(`UPDATE affiliates SET total_earned=987654 RETURNING id`)).rows.length===0,'banned admin cannot mutate affiliates');
  await deny(`INSERT INTO bonuses(name,type,amount) VALUES('Injected','welcome',100)`,'banned admin bonus insert denied');
  check((await run(`UPDATE banners SET title='hacked' RETURNING id`)).rows.length===0,'banned admin cannot mutate banners');
  await deny(`INSERT INTO banners(title,template) VALUES('Banned','promotional')`,'banned admin cannot create banner');
  await deny(`SELECT record_banner_click('${banner}')`,'banned banner click denied');
  await deny(`INSERT INTO storage.objects(bucket_id,name) VALUES('banners','banned.png')`,'banned admin storage insert denied');
  await deny(`INSERT INTO blog_posts(slug,title,content) VALUES('forged','Forged','text')`,'banned admin CMS insert denied');
  await owner();
  const unguarded=(await run(`SELECT count(*) n FROM pg_policies WHERE schemaname IN ('public','storage') AND lower(policyname) LIKE '%admin%' AND coalesce(qual,with_check,'') NOT LIKE '%is_admin%'`)).rows[0].n;
  check(unguarded===0,'all installed legacy admin policies require active admin');
  await asUser(uid(5));
  let missingCode;
  try { await run(`SELECT get_table_state('${uid(99)}')`); } catch(error) { missingCode=error.code; }
  check(missingCode==='P0002','missing table gives recoverable P0002');
  let forbiddenCode;
  try { await run(`SELECT get_table_state('${game}')`); } catch(error) { forbiddenCode=error.code; }
  check(forbiddenCode==='42501','inaccessible existing table differs from deleted table');
  await owner();
  check((await run(`INSERT INTO global_messages(user_id,content) VALUES('${uid(1)}',repeat('a',500)) RETURNING id`)).rows.length===1,'500-character community answer supported');
  await deny(`INSERT INTO global_messages(user_id,content) VALUES('${uid(1)}',repeat('a',501))`,'oversized community answer refused');
  await deny(`UPDATE wallets SET currency='EUR'`,'wallet currency cannot drift from MZN');
  await asUser(uid(1));
  check((await run(`SELECT * FROM community_knowledge`)).rows.length===0,'player cannot read admin knowledge');
  await deny(`SELECT write_community_knowledge('save','injected','Test','Facts',0)`,'player cannot write knowledge');
  await asUser(uid(4));
  await deny(`SELECT write_community_knowledge('save','injected','Test','Facts',0)`,'banned admin cannot write knowledge');
  await owner(); await run(`UPDATE profiles SET is_banned=false WHERE id='${uid(4)}'`);
  await asUser(uid(4));
  check((await run(`SELECT * FROM community_knowledge`)).rows.length===16,'admin sees seeded knowledge');
  await deny(`UPDATE community_knowledge SET is_active=false`,'admin direct mutation denied; audited RPC required');
  await run(`SELECT write_community_knowledge('save','newtopic','New topic','First draft',0)`);
  let topic=(await run(`SELECT * FROM community_knowledge WHERE topic_id='newtopic'`)).rows[0];
  check(!topic.is_active && topic.published_content===null,'draft not visible to bot');
  await run(`SELECT write_community_knowledge('publish','newtopic','','',1)`);
  await run(`SELECT write_community_knowledge('save','newtopic','New topic','Second draft',2)`);
  topic=(await run(`SELECT * FROM community_knowledge WHERE topic_id='newtopic'`)).rows[0];
  check(topic.published_content==='First draft' && topic.draft_content==='Second draft','draft changes do not leak before publication');
  await deny(`SELECT write_community_knowledge('publish','newtopic','','',2)`,'stale revision rejected');
  await run(`SELECT write_community_knowledge('publish','newtopic','','',3)`);
  await run(`SELECT write_community_knowledge('pause','newtopic','','',4)`);
  check(!(await run(`SELECT is_active FROM community_knowledge WHERE topic_id='newtopic'`)).rows[0].is_active,'topic can pause');
  await run(`SELECT write_community_knowledge('resume','newtopic','','',5)`);
  check((await run(`SELECT published_content FROM community_knowledge WHERE topic_id='newtopic'`)).rows[0].published_content==='Second draft','resume uses last publication');
  await deny(`SELECT write_community_knowledge('save','secret','Secret','sk-test-1234567890123456',0)`,'credential paste rejected');
  await deny(`SELECT write_community_knowledge('save','oversized','Test',repeat('x',2001),0)`,'topic size limit enforced');
  await owner();
  check(Number((await run(`SELECT count(*) n FROM audit_logs WHERE action LIKE 'community_knowledge_%'`)).rows[0].n)===6,'all knowledge edits audited atomically');
  const resetSQL=fs.readFileSync(path.join(root,'supabase/maintenance/reset_beta_credits_20261010.sql'),'utf8');
  // Guard failure must roll back the entire maintenance transaction.
  await run(`UPDATE private.app_config SET mode='paused'`);
  let resetDenied=false;
  try { await db.exec(resetSQL); } catch { resetDenied=true; await db.exec('ROLLBACK'); }
  check(resetDenied,'reset refuses non-beta mode');
  await run(`UPDATE private.app_config SET mode='beta'`);
  await run(`INSERT INTO games(host_id,stake,status) VALUES('${uid(1)}',50,'waiting')`);
  resetDenied=false;
  try { await db.exec(resetSQL); } catch { resetDenied=true; await db.exec('ROLLBACK'); }
  check(resetDenied,'reset refuses active tables');
  await run(`UPDATE games SET status='cancelled' WHERE status::text IN ('waiting','playing')`);
  const preserved=(await run(`SELECT (SELECT count(*) FROM profiles) profiles,(SELECT count(*) FROM games) games,(SELECT count(*) FROM private.game_effects) effects`)).rows[0];
  await db.exec(resetSQL);
  check(Number((await run(`SELECT sum(balance) n FROM wallets`)).rows[0].n)===0,'all beta balances zero');
  check(Number((await run(`SELECT count(*) n FROM transactions`)).rows[0].n)===0,'fictional transactions erased');
  check(Number((await run(`SELECT count(*) n FROM user_bonuses`)).rows[0].n)===0,'user bonus history erased');
  check(Number((await run(`SELECT count(*) n FROM affiliate_commissions`)).rows[0].n)===0,'commission history erased');
  check(JSON.stringify((await run(`SELECT (SELECT count(*) FROM profiles) profiles,(SELECT count(*) FROM games) games,(SELECT count(*) FROM private.game_effects) effects`)).rows[0])===JSON.stringify(preserved),'profiles, games and settlement tombstones retained');
  await run(`UPDATE auth.users SET email_confirmed_at=now() WHERE id='${uid(1)}'`);
  check(Number((await run(`SELECT balance FROM wallets WHERE user_id='${uid(1)}'`)).rows[0].balance)===0,'confirmation replay cannot restore old welcome credit');
  resetDenied=false;
  try { await db.exec(resetSQL); } catch { resetDenied=true; await db.exec('ROLLBACK'); }
  check(resetDenied,'one-time reset replay denied');
  // This audit migration is applied after legacy coverage so regression fixtures remain explicit.
  await owner();
  await db.exec(fs.readFileSync(path.join(root,'supabase/storage_setup.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261011153404_prelicense_participation_controls.sql'),'utf8'));
  await asUser(uid(1));
  await deny(`SELECT process_deposit('${uid(1)}',50)`,'undeclared territory blocks direct RPC credit');
  await deny(`SELECT confirm_demo_eligibility('PT',true)`,'non-MZ territory refused');
  await deny(`SELECT confirm_demo_eligibility('MZ',false)`,'terms acceptance required');
  await deny(`SELECT confirm_demo_eligibility(NULL,true)`,'missing territory refused');
  await deny(`SELECT * FROM private.participation_controls`,'private controls not exposed');
  await run(`SELECT confirm_demo_eligibility('MZ',true)`);
  await run(`SELECT process_deposit('${uid(1)}',100)`);
  const pauseGame=(await run(`SELECT process_create_game('${uid(1)}',50) result`)).rows[0].result.game_id;
  await deny(`SELECT self_exclude_demo(0)`,'zero-length pause denied');
  await deny(`SELECT self_exclude_demo(NULL)`,'missing pause denied');
  await run(`SELECT self_exclude_demo(30)`);
  const controls=(await run(`SELECT get_participation_controls() result`)).rows[0].result;
  check(controls.declared_country==='MZ' && controls.terms_version==='2026-10-11','self declaration and terms persisted');
  await run(`SELECT self_exclude_demo(1)`);
  check((await run(`SELECT get_participation_controls() result`)).rows[0].result.excluded_until===controls.excluded_until,'shorter pause cannot reduce restriction');
  await run(`SELECT confirm_demo_eligibility('MZ',true)`);
  check((await run(`SELECT get_participation_controls() result`)).rows[0].result.excluded_until===controls.excluded_until,'reconfirmation cannot clear pause');
  await deny(`SELECT process_deposit('${uid(1)}',50)`,'paused credit RPC denied');
  await deny(`SELECT process_create_game('${uid(1)}',50)`,'paused table creation denied');
  await deny(`SELECT process_join_game('${uid(1)}','${pauseGame}',NULL)`,'paused table join denied');
  await deny(`SELECT process_play_card('${pauseGame}','hearts-A','${uid(1)}')`,'paused manual play denied');
  await run(`SELECT process_cancel_game('${uid(1)}','${pauseGame}')`);
  await owner();
  check((await run(`SELECT id FROM games WHERE id='${pauseGame}'`)).rows.length===0,'paused owner can cancel waiting game');
  check(Number((await run(`SELECT balance FROM wallets WHERE user_id='${uid(1)}'`)).rows[0].balance)===100,'paused cancellation refunds demo entry');
  await asUser(uid(1));
  const pauseTicket=(await run(`SELECT create_support_ticket('Pausa e apoio','Pedido de apoio durante pausa') id`)).rows[0].id;
  check((await run(`SELECT count(*) n FROM live_messages WHERE conversation_id='${pauseTicket}'`)).rows[0].n===1,'pause preserves access to support');
  await deny(`SELECT * FROM admin_participation_controls()`,'non-admin cannot inspect other participation controls');
  await run(`INSERT INTO storage.objects(bucket_id,name) VALUES('avatars','${uid(1)}/avatar.png')`);
  await deny(`INSERT INTO storage.objects(bucket_id,name) VALUES('avatars','${uid(2)}/forged.png')`,'foreign avatar upload denied');
  await asUser(uid(2));
  await run(`INSERT INTO storage.objects(bucket_id,name) VALUES('avatars','${uid(2)}/avatar.png')`);
  check((await run(`UPDATE storage.objects SET name='${uid(2)}/stolen.png' WHERE name='${uid(1)}/avatar.png' RETURNING id`)).rows.length===0,'foreign avatar update has no permitted rows');
  check((await run(`DELETE FROM storage.objects WHERE name='${uid(1)}/avatar.png' RETURNING id`)).rows.length===0,'foreign avatar delete denied');
  await deny(`UPDATE storage.objects SET name='${uid(1)}/forged.png' WHERE name='${uid(2)}/avatar.png'`,'avatar cannot be moved to foreign namespace');
  check((await run(`SELECT get_participation_controls() result`)).rows[0].result.excluded_until===null,'another player cannot see pause');
  await owner();
  check(Number((await run(`SELECT count(*) n FROM audit_logs WHERE action='demo_table_cancelled' AND entity_id='${pauseGame}'`)).rows[0].n)===1,'cancelled waiting table retains audit event');
  check(Number((await run(`SELECT count(*) n FROM audit_logs WHERE action='demo_self_exclusion'`)).rows[0].n)===2,'both pause requests have atomic audit');
  await run(`UPDATE private.participation_controls SET excluded_until=now()-interval '1 second' WHERE user_id='${uid(1)}'`);
  await asUser(uid(1));
  await run(`SELECT process_deposit('${uid(1)}',50)`);
  await asUser(null,'anon');
  await deny(`SELECT self_exclude_demo(1)`,'anonymous pause denied');
  await deny(`SELECT get_participation_controls()`,'anonymous control read denied');
  await owner();
  await deny(`UPDATE wallets SET ledger_mode='production' WHERE user_id='${uid(1)}'`,'even owner cannot relabel a beta wallet as money');
  await deny(`UPDATE private.app_config SET mode='PRODUCTION'`,'database config has no production money state');
  const context = {db,check,deny,asUser,owner,uid,root};
  await require('./security-review.cjs')(context);
  await require('./admin-mfa-db.cjs')(context);
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229162624_multiplayer_lobby.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229162734_certification_controls.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229164405_random_table_offers.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229170858_fair_play_triage.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229171124_completed_trick_snapshot.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229171441_private_realtime_delivery.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229174800_invite_deadlines.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229175804_expected_turn.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229181100_turn_clock_after_locks.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229204000_single_game_start.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229220300_validate_deck.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229220500_offer_expiry.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229221500_support_reassignment.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229222000_serialize_beta_pause.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229222200_support_resolution.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261229231000_waiting_pause.sql'),'utf8'));
  await db.exec(fs.readFileSync(path.join(root,'supabase/migrations/20261230102254_isolate_authenticated_routines.sql'),'utf8'));
  await require('./certification-controls.cjs')(context);
  console.log(`PASS ${assertions} security/game assertions (local PostgreSQL; no deployed Supabase claim)`);
  await db.close();
}
main().catch(error=>{console.error('FAIL',error.stack); process.exitCode=1;});
