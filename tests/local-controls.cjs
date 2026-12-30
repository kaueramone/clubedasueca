// Live loopback Supabase RLS, Realtime and eligibility integration.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout:sleep } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')

module.exports=async function checkControls({sql,url,anonKey,accounts}) {
  assert(url==='http://127.0.0.1:56741' && [].concat(sql.options.host).every(host=>host==='127.0.0.1'))
  const preflight=await sql.unsafe(fs.readFileSync(path.join(__dirname,'../docs/gli/preflight.sql'),'utf8'))
  assert(preflight.length===27 && !preflight.some(r=>/ausente|rever permissões|verificar tabela/i.test(r.state)), 'Preflight mismatch')
  const publication=preflight.find(r=>r.control==='publicação de eventos').state.split(', ')
  for(const name of ['profiles','games','game_messages','game_players','wallets','chat_messages','global_messages','table_invites']) assert(publication.includes(name))
  const members=accounts.slice(-3)
  const [sender,recipient]=members
  const clients=members.map(member=>createClient(url,anonKey,{
    accessToken:async()=>member.access_token,
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  }))
  const [a,b,c]=clients
  const value=result=>{if(result.error) throw result.error;return result.data}
  const connected = async (client,index) => {
    await client.realtime.setAuth(members[index].access_token)
    const channel=client.channel('qa-local-private-'+index)
    // All clients receive the same filters, including the unrelated account.
    channel.on('postgres_changes',{event:'INSERT',schema:'public',table:'chat_messages',
      filter:'receiver_id=eq.'+recipient.id},event=>messages[index].push(event.new.id))
    channel.on('postgres_changes',{event:'UPDATE',schema:'public',table:'wallets',
      filter:'user_id=eq.'+sender.id},event=>balances[index].push(Number(event.new.balance)))
    await new Promise((resolve,reject)=>channel.subscribe(state=>{
      if(state==='SUBSCRIBED') resolve()
      if(['TIMED_OUT','CHANNEL_ERROR','CLOSED'].includes(state)) reject(Error('Private subscription failed'))
    },12000))
    return channel
  }
  async function until(fn) {
    for(let i=0;i<200;i++) { if(fn()) return; await sleep(50) }
    throw Error('Private events missed. Deliveries (direct/balance) '+JSON.stringify([messages,balances].map(group=>group.map(events=>events.length))))
  }
  const messages=[[],[],[]], balances=[[],[],[]]
  let gameId
  const cancel=async()=>{
    assert(value(await a.rpc('process_cancel_game',{p_user_id:sender.id,p_game_id:gameId})).success)
    gameId=null
  }
  try {
    const channels=await Promise.all(clients.map(connected))
    await sleep(900)
    const disallowed=await a.rpc('process_deposit',{p_user_id:sender.id,p_amount:50})
    assert(disallowed.error?.message.startsWith('IDENTITY_REQUIRED:'),'Missing identity must block new test credit')
    for (const name of ['admin_fair_play_signals','admin_demo_stats','process_expired_turns']) {
      const result=await c.rpc(name)
      assert(result.error?.code==='42501','Unexpected player access to '+name)
    }
    const message = value(await a.from('chat_messages').insert({
      sender_id:sender.id,receiver_id:recipient.id,content:'Teste de entrega local'
    }).select('id').single())
    assert.equal(value(await b.from('chat_messages').select('id').eq('id',message.id)).length,1)
    assert.equal(value(await c.from('chat_messages').select('id').eq('id',message.id)).length,0)
    assert.equal(value(await c.from('wallets').select('balance').eq('user_id',sender.id)).length,0)
    const edit = await b.from('chat_messages').update({content:'Alteração'}).eq('id',message.id)
    assert(edit.error?.code==='42501','Message text must remain immutable')
    assert(value(await b.from('chat_messages').update({is_read:true}).eq('id',message.id).select('is_read').single()).is_read)
    gameId=value(await a.rpc('process_create_game',{p_user_id:sender.id,p_stake:10})).game_id
    assert(gameId)
    await until(()=>messages[0].includes(message.id) && messages[1].includes(message.id) && balances[0].includes(90))
    await cancel()
    await until(()=>balances[0].includes(100))
    await sleep(1200)
    assert(channels.every(ch=>ch.state==='joined'),'Lost a test subscriber')
    assert(messages[2].length===0 && balances[1].length===0 && balances[2].length===0,'Unexpected event to third party')
    assert(messages[0].length===1 && messages[1].length===1 && balances[0].join(',')==='90,100','Duplicated private delivery')
    return {measuredAt:new Date().toISOString(),target:'local-supabase',preflight,profiles:3,
      missingDocumentCreditRefused:true,serverFunctionsDenied:3,recipientReadOnly:true,
      privateMessageDeliveries:{sender:1,recipient:1,unrelated:0},walletEvents:{owner:2,other:0},balanceRecovered:true}
  } finally {
    try { if(gameId) await cancel() } finally {for(const client of clients) client.realtime.disconnect()}
  }
}
