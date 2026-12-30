// Run the actual application actions against a narrow SQL adapter. Only
// Auth claims, the transport and Next cache invalidation are stand-ins.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file) {
  const text = fs.readFileSync(path.join(__dirname,'..','src',file),'utf8')
  const compilerOptions = { module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 }
  const script = new vm.Script(ts.transpileModule(text,{compilerOptions}).outputText)
  return (imports={}) => {
    const box = {exports:{}, require(name) {
      assert(Object.hasOwn(imports,name),'unexpected import '+name)
      return imports[name]
    }}
    script.runInNewContext(box)
    return box.exports
  }
}
const mfa = compile('lib/admin-mfa.ts')({'server-only':{}})
const faq = compile('features/chat/bot-responses.ts')()
const status = compile('features/chat/status.ts')()
const support = compile('features/chat/actions.ts')
const admin = compile('app/admin/actions.ts')

async function authenticate(tx,session) {
  await tx`set local role authenticated`
  await tx`select set_config('request.jwt.claim.sub',${session.id},true),
    set_config('request.jwt.claim.role','authenticated',true),
    set_config('request.jwt.claims',${JSON.stringify(session.claims)},true)`
}
function sessionActions(sql,session) {
  const asUser = fn => sql.begin(async tx => {
    await authenticate(tx,session)
    return fn(tx)
  })
  async function rpc(name,p) {
    try {
      const [{result}]=await asUser(tx=>{
        switch(name) {
          case 'create_support_ticket':
            return tx`select public.create_support_ticket(${p.p_subject},${p.p_message}) result`
          case 'create_game_support_ticket':
            return tx`select public.create_game_support_ticket(${p.p_game_id},${p.p_subject},${p.p_message}) result`
          case 'append_support_message':
            return tx`select public.append_support_message(${p.p_conversation_id},${p.p_message}) result`
          case 'set_support_ticket_status':
            return tx`select public.set_support_ticket_status(${p.p_conversation_id},${p.p_status}) result`
          default: throw Error('unexpected RPC '+name)
        }
      })
      return {data:result}
    } catch (error) {
      if(error.code!=='42501') throw error
      return {data:null,error}
    }
  }
  function from(name) {
    const filters={}
    let fields,patch,limit
    const read=async single=>{
      const data=await asUser(tx=>{
        if(name==='profiles' && patch) {
          assert(filters.id)
          if(patch.role==='admin') {
            assert(filters.role==='user' && filters.is_banned===false)
            return tx`update public.profiles set role='admin' where id=${filters.id}
              and role='user' and is_banned=false returning id`
          }
          assert.equal(patch.is_banned,!filters.is_banned)
          return tx`update public.profiles set is_banned=${patch.is_banned}
            where id=${filters.id} and is_banned=${filters.is_banned} returning id`
        }
        if(name==='profiles') return tx`select role,is_banned from public.profiles where id=${filters.id}`
        if(name==='public_profiles') return tx`select id,username,avatar_url from public.public_profiles
          where id in ${tx(filters.id)}`
        if(name==='live_messages') return tx`select * from public.live_messages
          where conversation_id=${filters.conversation_id} order by created_at,id limit ${limit}`
        if(name==='live_conversations' && filters.id) return tx`select user_id,status
          from public.live_conversations where id=${filters.id}`
        if(name==='live_conversations' && filters.user_id) return tx`select * from public.live_conversations
          where user_id=${filters.user_id} order by updated_at desc limit ${limit}`
        assert.equal(name,'live_conversations')
        assert.match(fields,/agent:profiles!agent_id\(username, role, is_banned\)/)
        return tx`select c.*,jsonb_build_object('username',u.username,'email',u.email) as "user",
          case when a.id is not null then jsonb_build_object('username',a.username,'role',a.role,'is_banned',a.is_banned) end as agent
          from public.live_conversations c left join public.profiles u on u.id=c.user_id
          left join public.profiles a on a.id=c.agent_id order by c.updated_at desc limit ${limit}`
      })
      if(single) assert(data.length<=1)
      return {data:single?data[0]??null:data}
    }
    return {
      select(columns){fields=columns;return this}, update(values){patch=values;return this},
      eq(field,value){filters[field]=value;return this}, in(field,values){filters[field]=values;return this},
      order(){return this}, limit(count){limit=count;return this},
      single(){return read(true)}, maybeSingle(){return read(true)},
      then(resolve,reject){return read(false).then(resolve,reject)},
    }
  }
  const client={rpc,from,auth:{
    getUser:async()=>({data:{user:{id:session.id}}}),
    getClaims:async()=>({data:{claims:session.claims},error:session.invalid?{code:'invalid'}:null}),
  }}
  const deps={
    '@/lib/supabase/server':{createClient:async()=>client},
    '@/lib/supabase/service':{createServiceClient:()=>({rpc:async name=>{
      assert.equal(name,'admin_fair_play_signals')
      const [{data}]=await sql.begin('read only',async tx=>{
        await tx`set local role service_role`
        return tx`select public.admin_fair_play_signals() data`
      })
      return {data}
    }})},
    '@/lib/admin-mfa':mfa,'next/cache':{revalidatePath(){}},'./bot-responses':faq,'./status':status,
  }
  return {asUser,support:support(deps),admin:admin(deps),session}
}
module.exports={authenticate,sessionActions}
