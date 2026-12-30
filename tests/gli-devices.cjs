'use strict'
// No dependencies or network. Only execute the rule definitions shipped in the
// tracked HTML. User files are parsed as JSON and never treated as script.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const page = path.join(__dirname,'../docs/gli/dispositivos/index.html')
const source = fs.readFileSync(page,'utf8').match(/<script id="regras">([\s\S]*?)<\/script>/)
assert(source)
const kit = vm.runInNewContext(source[1]+'\nKit',{},{
  timeout:1000,contextCodeGeneration:{strings:false,wasm:false}
})

function inspect(list) {
  assert(list.length===1 || list.length===2)
  const sheets=list.map(data=>{
    const report=kit.evaluate(data)
    return {
      plataforma:data.sessao.plataforma,estado:report.label,
      observados:report.observed,desvios:report.failed,impedidos:report.blocked,
      emFalta:report.missing,incoerencias:Object.values(report.errors),completa:report.complete
    }
  })
  const pair=list.length===2?kit.compare(...list):{ok:sheets[0].completa,label:'Só uma ficha'}
  return {fichas:sheets,completude:pair.ok,par:pair.label}
}

// Synthetic test data is constructed in memory only. It is never exported.
function sample(platform=0) {
  const cases={}
  for (const [k,,,,measures] of kit.cases) {
    cases[k]={estado:kit.states[1],motivo:null,
      medidas:Object.fromEntries(measures.map(([m,,min,max])=>[m,Math.min(max,Math.max(min,1))]))}
  }
  return {formato:kit.format,sessao:{
    plataforma:kit.fields[0][2][platform],rede:'4G',sistema:17,navegador:platform?17:129,
    inicio:'2026-10-12T10:00',fim:'2026-10-12T10:31',versao:'ab'.repeat(20)},
    fisico:true,revisto:true,casos:cases}
}

function test() {
  const fresh=()=>kit.parse(JSON.stringify(sample()))
  const ok=[fresh(),sample(1)]
  assert.equal(kit.cases.length,8)
  assert(inspect(ok).completude)
  assert(!inspect([fresh(),fresh()]).completude)
  const other=sample(1)
  other.sessao.versao='cd'.repeat(20)
  assert(!inspect([fresh(),other]).completude)
  const invalid=[
    x=>x.email='test@example.invalid',
    x=>x.sessao.versao='1234567890'.repeat(4),
    x=>x.sessao.rede='https://example.invalid',
    x=>x.sessao.inicio='2026-02-29T10:31',
    x=>x.sessao.sistema=1.5,
    x=>x.fisico='true',
    x=>x.casos.chat.motivo=kit.reasons[0],
    x=>x.casos.chat.medidas.entrega='1',
    x=>x.casos.chat.medidas.mensagens=-1,
    x=>x.casos.mesa.notas='P1',
    x=>x.casos.fim.estado='OK',
    x=>x.casos.saldo.medidas.intruso=0,
    x=>delete x.casos.saldo,
    x=>x.formato='outro',
  ]
  for (const edit of invalid) {
    const data=fresh()
    edit(data)
    assert.throws(()=>kit.parse(JSON.stringify(data)))
  }
  assert.throws(()=>kit.parse(' '.repeat(16385)))
  assert.throws(()=>kit.parse('{"__proto__":{}}'))
  assert.throws(()=>kit.parse('[]'))
  const partial=[
    x=>x.fisico=false,x=>x.revisto=false,x=>x.sessao.fim=x.sessao.inicio,
    x=>x.sessao.rede='Só Wi-Fi',x=>x.sessao.plataforma=null,
    x=>x.casos.pausa.medidas.corte=30,x=>x.casos.pausa.medidas.automaticas=2,
    x=>x.casos.privado.medidas.indevidas=1,x=>x.casos.fim.medidas.pontos=119,
    x=>x.casos.saldo.medidas.diferenca=1,x=>x.casos.chat.medidas.mensagens=4,
    x=>x.casos.troca.medidas.movel=null,x=>x.casos.hora.estado=kit.states[0],
    x=>x.casos.hora.estado=kit.states[2],x=>x.casos.hora.estado=kit.states[3],
    x=>Object.assign(x.casos.privado,{estado:kit.states[2],motivo:kit.reasons[7]}),
    x=>Object.assign(x.casos.troca,{estado:kit.states[3],motivo:kit.reasons[1]}),
  ]
  for (const edit of partial) {
    const data=fresh()
    edit(data)
    assert.equal(inspect([kit.parse(JSON.stringify(data))]).completude,false)
  }
  console.log('PASS · Regras sintéticas de duas plataformas, oito etapas, '+(invalid.length+3)+
    ' fichas inválidas e '+partial.length+' fichas incompletas ou com desvio. Sem ensaio físico.')
}
function main() {
  const args=process.argv.slice(2)
  if (!args.length) return test()
  if (args.shift()!=='--verificar' || ![1,2].includes(args.length)) {
    console.error('Uso: node tests/gli-devices.cjs --verificar android.json [ios.json]')
    process.exitCode=1
    return
  }
  try {
    const report=inspect(args.map(file=>{
      const stat=fs.lstatSync(file)
      assert(stat.isFile() && stat.size<=16384)
      return kit.parse(fs.readFileSync(file,'utf8'))
    }))
    console.log(JSON.stringify(report,null,2))
    if (!report.completude) process.exitCode=2
  } catch {
    console.error('Ficheiro recusado. Confirme o JSON, o formato da ficha e o limite de 16 KiB.')
    process.exitCode=1
  }
}
if (require.main===module) main()
module.exports={kit,page,sample}
