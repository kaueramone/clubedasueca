const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');

function gameModule(name) {
  const box = {exports:{}, require:gameModule};
  const source = fs.readFileSync(__dirname+'/../src/features/game/'+name+'.ts','utf8');
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText,box);
  return box.exports;
}

module.exports = async function certificationControls({db,check,deny,asUser,owner,uid}) {
  const rows = async sql => (await db.query(sql)).rows;
  const one = async sql => (await rows(sql))[0];
  const reset = async () => { await asUser(null, 'service_role'); await owner(); };
  await reset();
  await db.exec(`update profiles set is_banned=false where id in ('${uid(4)}','${uid(5)}');
    update wallets set balance=200;
    select set_config('request.jwt.claims','{}',false);`);
  for (const role of ['anon','authenticated']) {
    await asUser(role === 'anon' ? null : uid(1), role);
    await deny('select admin_demo_stats()', role+' cannot execute internal dashboard aggregate');
    await deny('select process_expired_turns()', role+' cannot run watchdog batch');
    await deny('insert into game_receipts default values',role+' cannot manufacture a receipt');
  }
  await asUser(null, 'anon');
  await deny('select * from global_messages', 'community messages restricted to authenticated accounts');
  await deny('select dashboard_heartbeat()', 'anonymous heartbeat denied');
  await asUser(uid(1));
  check(Number((await one('select dashboard_heartbeat() n')).n)===1,'heartbeat reports only aggregate activity');
  check(Number((await one('select dashboard_heartbeat() n')).n)===1,'second tab does not count twice');
  await asUser(uid(2));
  check(Number((await one('select dashboard_heartbeat() n')).n)===2,'second account counted');
  const direct = (await one(`insert into chat_messages(sender_id,receiver_id,content)
    values ('${uid(2)}','${uid(3)}','Privada') returning id`)).id;
  await deny(`insert into chat_messages(sender_id,receiver_id,content)
    values ('${uid(1)}','${uid(2)}','Falsa')`, 'private sender must match session');
  await asUser(uid(3));
  await deny(`update chat_messages set content='Substituída' where id='${direct}'`,'direct recipient may not alter message');
  check((await one(`update chat_messages set is_read=true where id='${direct}' returning is_read`)).is_read,'recipient can acknowledge delivery');
  await asUser(uid(1));
  check((await rows(`select * from chat_messages where id='${direct}'`)).length===0,'direct message hidden from third party');
  check((await rows(`select * from wallets where user_id='${uid(2)}'`)).length===0,'wallet hidden from third party');
  await deny(`update wallets set balance=123 where user_id='${uid(1)}'`,'wallet balance must change via RPC');
  await asUser(uid(2));
  await deny(`insert into global_messages(user_id,content) values ('${uid(1)}','Test')`,'community authorship enforced');
  await deny(`insert into global_messages(user_id,content,created_at) values ('${uid(2)}','Test',now())`,'client cannot choose chat timestamps');
  check((await one(`insert into global_messages(user_id,content) values ('${uid(2)}','Mensagem') returning content`)).content==='Mensagem','community member can post');
  await assert.rejects(rows(`insert into global_messages(user_id,content) values ('${uid(2)}','Test')`),/dois segundos/);
  await asUser(uid(4));
  await deny(`select * from admin_participation_controls()`, 'admin participation review requires AAL2');
  await db.exec(`select set_config('request.jwt.claims','{"aal":"aal2"}',false)`);
  await deny(`update profiles set is_banned=true where id='${uid(4)}'`, 'admin cannot disable own account');
  await db.exec(`update profiles set is_banned=true where id='${uid(5)}';
    update profiles set is_banned=true where id='${uid(5)}'`);
  check((await rows(`select id from audit_logs where action='ban_user' and user_id='${uid(4)}' and entity_id='${uid(5)}'`)).length===1, 'one attributable event for one ban despite retry');
  await asUser(uid(5));
  check((await rows('select * from global_messages')).length===0,'banned user cannot read community messages');
  await deny(`insert into global_messages(user_id,content) values ('${uid(5)}','Test')`,'banned member cannot send');
  await deny('select dashboard_heartbeat()', 'banned user excluded from presence');
  await reset();
  await db.exec(`create function private.fail_test_audit() returns trigger language plpgsql as $$
    begin raise exception 'test unavailable'; end $$;
    create trigger fail_test before insert on audit_logs for each row execute function private.fail_test_audit();`);
  await asUser(uid(4));
  await assert.rejects(rows(`update profiles set is_banned=false where id='${uid(5)}'`), /test unavailable/);
  check((await one(`select is_banned from profiles where id='${uid(5)}'`)).is_banned, 'audit failure rolls back change');
  await reset();
  await db.exec('drop trigger fail_test on audit_logs; drop function private.fail_test_audit();');
  await asUser(uid(4));
  await db.exec(`update profiles set is_banned=false where id='${uid(5)}';
    update profiles set role='admin' where id='${uid(5)}'`);
  check((await rows(`select id from audit_logs where action='promote_admin' and user_id='${uid(4)}' and entity_id='${uid(5)}'`)).length===1, 'promotion audit uses verified administrator');
  await db.exec(`select set_config('request.jwt.claims','{}',false)`);
  // Observe actual updates, including intermediate rows from the same commit.
  await reset();
  await db.exec(`create temp table opening_updates (complete boolean);
    create function private.test_start() returns trigger language plpgsql as $$
    begin
      if current_setting('test.fail_at_start',true)='yes' then raise exception 'test unavailable'; end if;
      insert into opening_updates values(new.status='playing' and new.trump_card is not null
        and new.trump_suit is not null and new.current_turn=1 and new.turn_started_at is not null);
      return new;
    end $$;
    create trigger test_start after update on public.games for each row execute function private.test_start();`);
  let game;
  for (let i=1;i<=4;i++) {
    await asUser(uid(i));
    await rows("select confirm_demo_eligibility('MZ',true)");
    if (i===4) {
      await rows("select set_config('test.fail_at_start','yes',false)");
      await assert.rejects(rows(`select process_join_game('${uid(i)}','${game}',null)`),/test unavailable/);
      await reset();
      await rows("select set_config('test.fail_at_start','no',false)");
      const state=await one(`select status, (select count(*)::int from game_players where game_id=g.id) seats,
        (select count(*)::int from transactions where type='bet' and reference_id=g.id) debits,
        (select count(*)::int from game_players where game_id=g.id and jsonb_array_length(hand)>0) hands
        from games g where g.id='${game}'`);
      check(state.status==='waiting' && state.seats===3 && state.debits===3 && state.hands===0,
        'failed opening rolls back fourth seat, debit and all four hands');
      await asUser(uid(i));
    }
    if (i===1) game=(await one(`select process_create_game('${uid(i)}',50) result`)).result.game_id;
    else await rows(`select process_join_game('${uid(i)}','${game}',null)`);
  }
  await reset();
  const updates=await rows('select * from opening_updates');
  check(updates.length===1 && updates[0].complete,'fourth seat produces one complete table update');
  await db.exec('drop trigger test_start on games; drop function private.test_start(); drop table opening_updates;');
  await asUser(null,'service_role');
  const stats=(await one('select admin_demo_stats() s')).s;
  check(stats.active===2 && stats.playing===1 && stats.waiting===0 && stats.balance===Number((await one('select sum(balance) n from wallets')).n), 'live stats match SQL totals');
  const batch = async () => (await one('select process_expired_turns() b')).b;
  check((await batch()).processed===0,'watchdog skips unexpired games');
  const first=await one(`select user_id,hand->>0 card from game_players where game_id='${game}' and position=1`);
  await asUser(first.user_id);
  await deny(`select process_play_card('${game}','${first.card}','${first.user_id}')`,'legacy manual submit is internal only');
  const play = `select process_play_card('${game}','${first.card}','${first.user_id}',`;
  check((await one(play+'null::timestamptz) r')).r.error.includes('turno'),'manual play requires original turn');
  check((await one(play+`(select turn_started_at + interval '1 microsecond' from games where id='${game}')) r`)).r.error.includes('turno'),'manual play rejects a different microsecond');
  check((await one(play+`(select turn_started_at from games where id='${game}')) r`)).r.success,'first manual play');
  check((await one(`select get_table_state('${game}') s`)).s.game.previous_trick_cards.length===0,'no partial trick disclosed as completed');
  await asUser(null,'service_role');
  for(let turn=1;turn<40;turn++) {
    await rows(`update games set turn_started_at=now()-interval '31 seconds' where id='${game}'`);
    const status=await batch();
    check(status.processed===1 && status.failed===0,'watchdog recovers exactly one play');
    if (turn===3) {
      await asUser(uid(1));
      const state=(await one(`select get_table_state('${game}') s`)).s.game;
      check(state.current_trick_cards.length===0 && state.previous_trick_cards.length===4 &&
        state.previous_trick_cards[0].card===first.card, 'first complete trick preserved on turn advance');
      await asUser(null,'service_role');
    }
  }
  check((await batch()).processed===0,'finished game is never replayed by watchdog');
  const receipts=await rows(`select * from game_receipts where game_id='${game}'`);
  check(receipts.length===4 && receipts.reduce((sum,r)=>sum+Number(r.received),Number(receipts[0].table_fee))===200, 'four receipts conserve the entire pot');
  check((await rows(`select * from game_moves where game_id='${game}' and automatic`)).length===39,'timeout markers cover the 39 automatic moves');
  check((await rows(`select * from game_moves where game_id='${game}' and not automatic`)).length===1,'manual play correctly distinguished');
  await asUser(uid(1));
  const own=await one(`select * from game_receipts where game_id='${game}'`);
  check(own.user_id===uid(1) && (await rows('select * from game_receipts')).length===1, 'only own receipt visible');
  await deny(`update game_receipts set received=999 where user_id='${uid(1)}'`, 'player cannot edit receipts');
  const snapshot=(await one(`select get_table_state('${game}') s`)).s;
  const moves=await rows(`select player_id,card,trick_number,automatic,played_at from game_moves where game_id='${game}' order by trick_number,played_at`);
  check(moves.length===40 && snapshot.game.status==='finished', 'participant can recall entire game');
  check(snapshot.game.previous_trick_cards.map(c=>c.card).join()===moves.slice(-4).map(m=>m.card).join(),'tenth trick preserved at settlement');
  const {recallGame}=gameModule('recall');
  const replay=recallGame(snapshot.game,snapshot.players,moves);
  check(replay?.length===10 && replay.at(-1).score.A===snapshot.game.score_a, 'reconstructed SQL game agrees with TypeScript trick winners and final scores');
  check(!recallGame(snapshot.game,snapshot.players,moves.slice(1)), 'reject incomplete history');
  check(!recallGame(snapshot.game,snapshot.players,[moves[1],...moves.slice(1)]), 'reject duplicate cards');
  check(!recallGame({...snapshot.game,score_b:0.5},snapshot.players,moves), 'reject conflicting result');
  check(!recallGame({...snapshot.game,status:'playing'},snapshot.players,moves), 'never render a live game as a replay');
  await asUser(uid(5));
  check((await rows(`select * from game_receipts where game_id='${game}'`)).length===0,'outsider cannot read private receipt');
  check((await rows(`select * from game_moves where game_id='${game}'`)).length===0,'outsider cannot read move history');
  await asUser(null,'anon');
  await deny('select random_table()','anonymous random requests rejected');
  const suggest = async (offer,accept) => (await one(offer
    ? `select random_table('${offer}',${accept}) r`
    : 'select random_table() r')).r;
  await asUser(uid(1));
  const open=(await one(`select process_create_game('${uid(1)}',10) r`)).r.game_id;
  check((await suggest()).state==='empty','host cannot be offered own table');
  await asUser(uid(2));
  const balance=async()=>Number((await one(`select balance from wallets where user_id='${uid(2)}'`)).balance);
  const original=await balance();
  const firstOffer=await suggest();
  const validity=Date.parse(firstOffer.expires_at)-Date.parse(firstOffer.server_now);
  check(validity>0 && validity<=60000,'offer uses authoritative expiry and server time');
  check(firstOffer.occupied===1 && firstOffer.stake===10 && !('hand' in firstOffer),'suggestion displays only public details');
  check((await suggest()).id===firstOffer.id,'repeated request returns pending proposal');
  await deny('select * from private.table_offers','clients cannot edit or enumerate suggestions');
  await asUser(uid(3));
  await deny(`select random_table('${firstOffer.id}',true)`,'another player cannot accept the offer');
  await asUser(uid(2));
  check((await suggest(firstOffer.id,false)).state==='declined','decline registered');
  check((await suggest(firstOffer.id,true)).state==='declined','decline cannot turn into a join');
  const past=await suggest();
  await reset();
  await rows(`update private.table_offers set offered_at=now()-interval '61 seconds' where id='${past.id}'`);
  await asUser(uid(2));
  check((await suggest(past.id,true)).state==='expired','deadline rechecked on acceptance');
  check(await balance()===original,'suggestions, expiry and declines never debit');
  const proposal=await suggest();
  await asUser(uid(3));
  const pending=await suggest();
  await rows('select self_exclude_demo(1)');
  await deny(`select random_table('${pending.id}',true)`,'pause between offer and decision blocks entry');
  check((await suggest(pending.id,false)).state==='declined','paused account can decline');
  await asUser(uid(2));
  const accepted=await suggest(proposal.id,true);
  check(accepted.state==='accepted' && accepted.game_id===open,'acceptance joins proposed table only');
  check((await suggest(proposal.id,true)).state==='accepted' && await balance()===original-10,'double confirmation only debits once');
  await asUser(uid(4));
  const cancelled=await suggest();
  await asUser(uid(1));
  await rows(`select process_cancel_game('${uid(1)}','${open}')`);
  await asUser(uid(4));
  check((await suggest(cancelled.id,true)).state==='unavailable','cancelled table cannot be joined');
  await reset();
  check((await rows(`select id from audit_logs where entity_id='${open}' and action='demo_random_table_decision'`)).length===5,'offer choices remain available after cancellation');
  check((await rows(`select id from audit_logs where entity_id='${open}' and action='demo_seat_taken'`)).length===2,'seat audit covers creation and random assignment');
  await reset();
  const controls = await rows(fs.readFileSync(__dirname+'/../docs/gli/preflight.sql','utf8'));
  const missing = controls.filter(row => /ausente|rever permissões|verificar tabela/i.test(row.state));
  check(controls.length===27 && missing.length===0,'database preflight checks pass '+JSON.stringify(missing));
};
