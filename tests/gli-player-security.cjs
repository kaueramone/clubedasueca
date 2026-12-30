// Execute the actual MFA helper and Next server action, isolated from Auth and PostgREST.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function compile(file, imports={}) {
  const box = {exports:{}, require(name) {
    assert(Object.hasOwn(imports,name),'unexpected dependency')
    return imports[name]
  }}
  const source = fs.readFileSync(path.join(__dirname,'..','src',file),'utf8')
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText,box)
  return box.exports
}

async function actions() {
  const updates=[],refreshes=[]
  let session=true, response={data:{active:1}}
  const change=compile('app/dashboard/limits/actions.ts',{
    'next/cache':{revalidatePath:target=>refreshes.push(target)},
    '@/lib/supabase/server':{createClient:async()=>({
      auth:{getUser:async()=>({data:{user:session?{id:'owner'}:null}})},
      rpc:async(name,params)=>{
        updates.push({name,...params})
        return response
      },
    })},
  }).changePlayerLimit
  async function submit(kind,value,revision='0') {
    const data=new FormData()
    data.append('kind',kind)
    data.append('value',value)
    data.append('revision',revision)
    data.append('user_id','other')
    return change({},data)
  }
  session=false
  assert.match((await submit('stake','0')).error,/sessão/)
  session=true
  for (const fields of [['loss','-1'],['stake','2.001'],['minutes','1.5'],['minutes','1441'],['stake','100001'],
    ['daily','0'],['stake','1','2147483648'],['stake','1','-1'],['loss',''],['minutes','1e1'],['minutes','NaN']]) {
    assert((await submit(...fields)).error)
  }
  assert.equal(updates.length,0)
  assert((await submit('loss','0')).success)
  assert((await submit('stake','10,01','3')).success)
  assert.deepEqual(updates,[
    {name:'set_player_limit',p_kind:'loss',p_value:0,p_revision:0},
    {name:'set_player_limit',p_kind:'stake',p_value:10.01,p_revision:3},
  ])
  response={data:{effective_at:'2099-01-01'}}
  assert.match((await submit('minutes','90')).success,/agendado/)
  for(const [code,expected] of [['P7113',/autenticador/],['P7114',/mudou/],['42501',/pausa/],['XX000',/consultar/]]) {
    response={error:{code,message:'internal failure'}}
    assert.match((await submit('minutes','1440')).error,expected)
  }
  assert.deepEqual(refreshes,Array(4).fill('/dashboard/limits'))
}

async function authentication() {
  const {playerAssurance,enrolPlayer,confirmPlayer}=compile('lib/player-mfa.ts')
  const owner='player'
  const original={id:'old',factor_type:'totp',status:'unverified',friendly_name:'Clube da Sueca'}
  const other={...original,id:'different',friendly_name:'Other'}
  const removed=[]
  let session={id:owner,factors:[original,other]},level='aal1',challenges=0,inconsistent=false
  const auth={
    getUser:async()=>({data:{user:session}}),
    mfa:{
      getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:level}}),
      unenroll:async({factorId})=>{
        removed.push(factorId)
        session.factors=session.factors.filter(f=>f.id!==factorId)
        return {}
      },
      enroll:async({factorType,friendlyName})=>{
        assert.equal(factorType,'totp')
        assert.equal(friendlyName,original.friendly_name)
        const id='new'
        session.factors.push({...original,id})
        return {data:{id,totp:{qr_code:'<svg/>',secret:'synthetic'}}}
      },
      challengeAndVerify:async({factorId,code})=>{
        challenges++
        if(code!=='000123') return {error:{message:'unverified'}}
        if(!inconsistent) level='aal2'
        const factor=session.factors.find(f=>f.id===factorId)
        factor.status='verified'
        return {data:{}}
      },
    },
  }
  const enrolled=await enrolPlayer(auth,owner)
  assert.equal(enrolled.factorId,'new')
  assert.match(enrolled.qr,/^data:image\/svg\+xml/)
  assert.deepEqual(removed,['old'])
  assert.equal((await playerAssurance(auth,owner)).verified,false)
  assert.equal(await confirmPlayer(auth,owner,'new','12345'),false)
  await assert.rejects(confirmPlayer(auth,owner,'missing','000123'))
  await assert.rejects(confirmPlayer(auth,'wrong','new','000123'))
  assert.equal(challenges,0)
  assert.equal(await confirmPlayer(auth,owner,'new','111111'),false)
  inconsistent=true
  await assert.rejects(confirmPlayer(auth,owner,'new','000123'))
  inconsistent=false
  assert.equal(await confirmPlayer(auth,owner,'new','000123'),true)
  assert.equal((await playerAssurance(auth,owner)).verified,true)
  await assert.rejects(enrolPlayer(auth,owner))
  assert.deepEqual(removed,['old'])
  level='aal1'
  assert.equal((await playerAssurance(auth,owner)).verified,false)
  assert.equal(await confirmPlayer(auth,owner,'new','000123'),true)
  session={...session,is_anonymous:true}
  await assert.rejects(playerAssurance(auth,owner))
  session=null
  await assert.rejects(enrolPlayer(auth,owner))
}
Promise.all([actions(),authentication()]).then(()=>console.log('PASS player MFA and limit actions (isolated SDK doubles)'))
  .catch(error=>{console.error('FAIL',error.name,error.message?.slice(0,100));process.exitCode=1})
