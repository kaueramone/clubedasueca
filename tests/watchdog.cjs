const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports) {
  const box = {exports:{}, process:{env:{CRON_SECRET:'synthetic'}}, require(name) {
    if (!(name in imports)) throw Error('Unexpected import '+name)
    return imports[name]
  }}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {compilerOptions:{
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
  }}).outputText, box)
  return box.exports
}
async function main() {
  const calls = []
  let respond
  const worker = load('src/features/game/internal.ts', {
    'server-only':{}, '@/lib/supabase/service':{createServiceClient:()=>({
      rpc:async (name,args) => {
        assert.equal(name,'process_expired_turns')
        calls.push(args)
        return respond(calls.length)
      },
    })},
  })
  const {POST} = load('src/app/api/games/tick/route.ts', {
    'next/server':{NextResponse: Response}, '@/features/game/internal':worker,
  })
  const post = token=>POST({headers:new Headers({authorization:token})})
  assert.equal((await post('invalid')).status,401)
  assert.equal(calls.length,0)
  respond = i=>({data:{processed:i<=15?20:1,failed:0,more:i<=15,before:'fixed',after_time:'t'+i,after_id:'id'+i}})
  const ok=await post('Bearer synthetic')
  assert.equal(ok.status,200)
  assert.deepEqual(await ok.json(),{success:true,processed:301,failed:0,capped:false})
  assert.deepEqual({...calls[15]},{p_before:'fixed',p_after_time:'t15',p_after_id:'id15'})
  respond = ()=>({data:{processed:1,failed:1,more:false}})
  assert.equal((await post('Bearer synthetic')).status,503)
  respond = ()=>({error:{message:'private database details'}})
  const failure=await post('Bearer synthetic')
  assert.equal(failure.status,503)
  assert.doesNotMatch(await failure.text(),/private database details/)
  respond = i=>({data:{processed:20,failed:0,more:true,before:'fixed',after_time:'t'+i,after_id:'id'+i}})
  const capped=await post('Bearer synthetic')
  assert.equal(capped.status,503)
  assert.deepEqual(await capped.json(),{success:false,processed:1000,failed:0,capped:true})
  console.log('PASS watchdog route: authorization, 301 turns, cursor, partial failure, redaction and bounded overload')
}
main().catch(e=>{console.error(e);process.exitCode=1})
