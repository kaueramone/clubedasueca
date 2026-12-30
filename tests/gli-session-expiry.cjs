// Exercise our middleware and the installed SSR client with an invalidated
// synthetic session. Auth responses are in memory. All outbound fetch is denied.
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')
const assert=require('node:assert/strict')
const {NextRequest,NextResponse}=require('next/server')
const {createServerClient}=require('@supabase/ssr')
const origin='https://clubedasueca.co.mz'
const endpoint='https://fixture.invalid'
const cookie='sb-fixture-auth-token'
const filename=path.join(__dirname,'../src/lib/supabase/middleware.ts')
const body=fs.readFileSync(filename,'utf8')
const session={access_token:'expired-fixture',refresh_token:'revoked-fixture',
  expires_at:1,expires_in:1,token_type:'bearer',user:{id:'local-fixture'}}
const encoded='base64-'+Buffer.from(JSON.stringify(session)).toString('base64url')

async function test(){
  let exchanges=0,unexpected=0
  const authOnly=async(url,options)=>{
    if(String(url)!==endpoint+'/auth/v1/token?grant_type=refresh_token' || options.method!=='POST'){
      unexpected++
      throw Error('Unexpected request')
    }
    exchanges++
    return Response.json({code:'refresh_token_not_found',error_code:'refresh_token_not_found',
      message:'Synthetic test session no longer available'},{status:400,headers:{'x-supabase-api-version':'2024-01-01'}})
  }
  const modules={
    'next/server':{NextRequest,NextResponse},
    '@supabase/ssr':{createServerClient:(url,key,config)=>
      createServerClient(url,key,{...config,global:{fetch:authOnly}})},
  }
  const box={exports:{},process:{env:{NEXT_PUBLIC_SUPABASE_URL:endpoint,NEXT_PUBLIC_SUPABASE_ANON_KEY:'synthetic'}},
    require(name){assert.ok(Object.hasOwn(modules,name));return modules[name]}}
  vm.runInNewContext(ts.transpileModule(body,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,box)
  const {updateSession}=box.exports
  const cases=[]
  for(const route of ['/','/dashboard','/admin']){
    for(const split of [false,true]){
      const names=split?[cookie+'.0',cookie+'.1']:[cookie]
      const chunks=split?[encoded.slice(0,70),encoded.slice(70)]:[encoded]
      const headers={cookie:names.map((name,i)=>name+'='+chunks[i]).join('; ')+'; sueca_age_v1=adult-v1'}
      const request=new NextRequest(origin+route,{headers})
      const before=exchanges
      const response=await updateSession(request)
      assert.equal(exchanges-before,1)
      assert.equal(response.status,route==='/'?200:307)
      if(route!=='/'){
        assert.equal(response.headers.get('location'),origin+'/login')
        assert.match(response.headers.get('cache-control'),/no-store/)
      }
      for(const name of names){
        assert.equal(response.cookies.get(name)?.maxAge,0)
        assert.equal(response.cookies.get(name)?.value,'')
        assert.equal(request.cookies.get(name)?.value,'')
      }
      assert.equal(request.cookies.get('sueca_age_v1').value,'adult-v1')
      assert.equal(response.cookies.get('sueca_age_v1'),undefined)
      assert.ok(!JSON.stringify([...response.headers]).includes('revoked-fixture'))
      const retry=await updateSession(new NextRequest(origin+route,{headers:{cookie:'sueca_age_v1=adult-v1'}}))
      assert.equal(retry.status,response.status)
      assert.equal(exchanges-before,1)
      cases.push({route,split,status:response.status,cleared:names.length,noRetry:true})
    }
  }
  assert.equal(unexpected,0)
  return {status:'PASS',at:new Date().toISOString(),target:'local Next middleware, synthetic Auth 400',
    code:'refresh_token_not_found',exchanges,external:unexpected,cases}
}
const originalFetch=global.fetch
const originalError=console.error
let warnings=0
global.fetch=async()=>{throw Error('Network disabled')}
console.error=(error,...args)=>{
  if(error?.code==='refresh_token_not_found')warnings++
  else originalError('Unexpected SDK log',error?.name||typeof error,args.length)
}
test().then(report=>console.log(JSON.stringify({...report,sdkErrorLogs:warnings},null,2)))
  .catch(e=>{originalError('FAIL expired session',e.code??e.name,e.stack?.match(/gli-session-expiry\.cjs:(\d+)/)?.[1]);process.exitCode=1})
  .finally(()=>{global.fetch=originalFetch;console.error=originalError})
