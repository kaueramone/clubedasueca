// Reconstruct completed synthetic games inside the loopback test project.
// No real profile fields, e-mails, login identifiers or database IDs are exported.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')
function feature(name) {
  const box={exports:{},require:relative=>feature(relative.replace('./',''))}
  const source=fs.readFileSync(path.join(__dirname,'../src/features/game/'+name+'.ts'),'utf8')
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText,box)
  return box.exports
}
module.exports=async function report({sql,url,accounts}) {
  assert(url==='http://127.0.0.1:56741' && [].concat(sql.options.host).every(host=>host==='127.0.0.1'))
  const {recallGame}=feature('recall')
  const known=new Set(accounts.map(a=>a.id))
  const results=[]
  await sql.begin('isolation level repeatable read read only',async tx=>{
    const candidates=await tx`select id,stake::int,created_at,status,trump_suit,trump_card,score_a,score_b,winner_team,
      (select count(*)::int from game_moves m where m.game_id=g.id and m.automatic) automatic
      from games g where status='finished' order by created_at desc`
    const examples=[candidates.find(g=>g.automatic===1),candidates.find(g=>g.automatic===0 && g.stake===50)]
    for(const entry of examples) {
      assert(entry,'Expected both the timeout and Chromium scenarios')
      const {id,...game}=entry
      const seats=await tx`select p.user_id,p.position,p.team,r.balance_after::numeric(12,2),r.received,
        r.table_fee,r.recorded_at,
        (select coalesce(sum(t.amount),0) from transactions t where t.wallet_id=w.id and t.reference_id=p.game_id) net
        from game_players p join game_receipts r using (game_id,user_id) join wallets w using(user_id)
        where p.game_id=${id} order by p.position`
      const moves=await tx`select player_id,card,trick_number,played_at,automatic from game_moves
        where game_id=${id} order by trick_number,played_at`
      assert(seats.length===4 && seats.every(s=>known.has(s.user_id)),'Unknown local participant')
      const replay=recallGame(game,seats,moves)
      assert(replay?.length===10 && moves.every(m=>typeof m.automatic==='boolean'),'Recall or provenance mismatch')
      const index=new Map(seats.map(s=>[s.user_id,s.position]))
      const receipts=seats.map(s=>{
        assert.equal(Number(s.net),Number(s.received)-game.stake)
        assert.equal(s.table_fee,seats[0].table_fee)
        return {position:s.position,team:s.team,openingCredits:Number(s.balance_after)-Number(s.net),
          stake:game.stake,received:Number(s.received),closingCredits:Number(s.balance_after),settledAt:s.recorded_at}
      })
      const fee=Number(seats[0].table_fee)
      assert.equal(receipts.reduce((v,s)=>v+s.received,fee),4*game.stake)
      results.push({scenario:entry.automatic?'timeout':'four-browser-contexts',game,fee,receipts,
        tricks:replay.map(t=>({trick:t.number,points:t.points,winner:t.winner.position,score:t.score,
          plays:t.cards.map(m=>({position:index.get(m.player_id),card:m.card,automatic:m.automatic,at:m.played_at}))}))})
    }
  })
  return {measuredAt:new Date().toISOString(),target:'local-supabase',synthetic:true,currency:'demo credits',results}
}
