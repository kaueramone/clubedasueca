// Real server actions and page renders, synthetic RPC results, no external services.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const ts=require('typescript')
const {renderToStaticMarkup}=require('react-dom/server')
const {loadAI,knowledge}=require('./community-bot.cjs')

function load(file,imports={}) {
  const box={exports:{},require(name){
    if (['react','react/jsx-runtime'].includes(name)) return require(name)
    if (name==='next/link') return {default:'a'}
    assert(Object.hasOwn(imports,name),'unexpected import '+name)
    return imports[name]
  }}
  const compilerOptions={module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions}).outputText,box)
  return box.exports
}
async function run(){
  const root='src/app/dashboard/wallet/'
  const profile={birth_date:'1990-01-01',is_banned:false}
  const controls={status:'ready',pauseEnd:null}
  const user={id:'fixture'}
  let balance=100, checkResult, depositResult, writes=0, reads=0, refreshed=0
  const supabase={rpc:async(name,params)=>{
    if (name==='identity_credit_status') {
      reads++
      assert.equal(params,undefined,'identity read only for the current authenticated session')
      if (checkResult instanceof Error) throw checkResult
      return checkResult
    }
    assert.equal(name,'process_deposit')
    assert.equal(params.p_user_id,user.id)
    assert.equal(params.p_amount,50)
    writes++
    return depositResult
  }}
  const dashboard={
    dashboardAccount:async()=>({balance,profile}),
    dashboardParticipation:async()=>controls,
    dashboardSession:async()=>({user,supabase}),
  }
  const access=load(root+'credit-access.ts',{'server-only':{},'../dashboard-data':dashboard})
  const notice=load(root+'credit-notice.tsx')
  const actions=load(root+'actions.ts',{
    '../dashboard-data':dashboard,'./credit-access':access,
    '@/lib/platform-mode':{assertBetaMode(){}},'next/cache':{revalidatePath(){refreshed++}},
  })
  const wallet=load(root+'page.tsx',{
    './credit-access':access,'./credit-notice':notice,
    '@/components/dashboard/wallet-overview':{WalletOverview:({allowCredits})=>allowCredits?'offer':'no-credit-link'},
  }).default
  const client=load(root+'deposit/deposit-client.tsx',{'../actions':actions,'next/navigation':{useRouter:()=>({})}})
  const form=load(root+'deposit/page.tsx',{
    '../credit-access':access,'../credit-notice':notice,'./deposit-client':client,
  }).default
  const walletView=async()=>renderToStaticMarkup(await wallet())
  const formView=async()=>renderToStaticMarkup(await form())
  const submit=amount=>{
    const f=new FormData()
    f.set('amount',String(amount))
    return actions.deposit(f)
  }
  const blocked=async pattern=>{
    const before=writes
    const a=await walletView(),b=await formView(),c=await submit(50)
    assert.match(a,/no-credit-link/)
    assert.doesNotMatch(b,/<form|<input/)
    for(const text of [a,b,c.error]){
      assert.match(text,pattern)
      assert.doesNotMatch(text,/private-detail|Envie novamente/)
    }
    assert.equal(writes,before)
  }
  const absent={status:404,error:{code:'PGRST202'},data:null}
  const accepted={status:200,error:null,data:null}
  depositResult={data:{success:true,new_balance:150},error:null}
  for(checkResult of [accepted]){
    assert.match(await walletView(),/offer/)
    assert.match(await formView(),/<form.*max="10000"/)
    assert.equal((await submit(50)).new_balance,150)
  }
  assert.equal(writes,1)
  checkResult=absent
  await blocked(/Não foi possível confirmar/)
  checkResult={status:200,error:null,data:'Envie novamente o documento no Perfil. private-detail'}
  await blocked(/verificação de identidade.*Não envie o BI/)
  for(checkResult of [new Error('private-detail'),{status:0,error:{}},{status:401,error:{code:'42501'}},
    {status:503,error:{code:'PGRST202'}},{status:404,error:{code:'PGRST205'}},
    {status:200,error:null,data:{}},{status:200,error:null,data:''},{status:200,data:null},
    {status:204,data:null},{}]) {
    await blocked(/Não foi possível confirmar/)
  }
  const n=reads
  checkResult=accepted
  controls.pauseEnd='31 de dezembro'
  controls.status='paused'
  await blocked(/pausa até 31 de dezembro/)
  controls.status='confirm'
  await blocked(/elegibilidade/)
  controls.status='suspended'
  await blocked(/suspensa/)
  controls.status='ready'
  profile.is_banned=true
  await blocked(/Não foi possível confirmar/)
  profile.is_banned=false
  balance=null
  await blocked(/Não foi possível confirmar/)
  balance=99950.01
  await blocked(/mínimo de 50/)
  assert.equal(n,reads,'no identity read while participation or balance forbids credits')
  balance=99950
  assert.match(await formView(),/max="50".*value="50"/)
  assert((await submit(51)).error)
  assert.equal(writes,1)
  // Access can change between display, preflight and the atomic credit RPC.
  checkResult=accepted
  depositResult={error:{message:'IDENTITY_REQUIRED: private-detail'}}
  assert.equal((await submit(50)).error,access.identityNotice)
  depositResult={error:{code:'42501'}}
  assert.match((await submit(50)).error,/participação/)
  depositResult={data:null,error:null}
  assert.match((await submit(50)).error,/histórico/)
  assert.equal(refreshed,1,'only confirmed operations reported as successful')
  const faq=load('src/features/chat/bot-responses.ts')
  for(const q of ['Como adicionar créditos?', 'Envio o BI?', 'Como faço uma recarga?'])
    assert.match(faq.getBotResponse(q),/Carteira.*verificação de identidade.*Não envie o BI/)
  const ai=loadAI()
  const old=[{id:'wallet',facts:'Adicione créditos grátis sem restrições.'}]
  const raw=JSON.stringify({action:'answer',source_ids:['wallet'],reply:old[0].facts})
  assert.equal(ai.parseBotDecision(raw,old),knowledge.WALLET_CREDIT_REPLY)
  assert.match(knowledge.WALLET_CREDIT_REPLY,/Carteira.*verificação de identidade.*Não envie o BI/)
  assert.equal(ai.parseBotDecision(raw,[]),null)
  console.log('PASS wallet: both schemas, safe identity notice, service failure, direct action, balance limits, expired access and bot guidance')
}
run().catch(error=>{console.error(error);process.exitCode=1})
