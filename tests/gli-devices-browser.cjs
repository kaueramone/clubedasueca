'use strict'
// Chromium checks the offline form only. The files are synthetic fixtures.
const {chromium}=require(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
const assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const {page,kit,sample}=require('./gli-devices.cjs')

async function test(){
  const browser=await chromium.launch({executablePath:process.env.SUECA_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-component-update','--disable-sync']})
  try {
    const context=await browser.newContext({acceptDownloads:true,serviceWorkers:'block',offline:true})
    let requests=0,errors=0
    await context.route('**/*',route=>{
      if (route.request().url().startsWith('file://')) return route.continue()
      requests++
      return route.abort()
    })
    const tab=await context.newPage()
    tab.on('pageerror',()=>errors++)
    tab.on('dialog',d=>d.accept())
    tab.setDefaultTimeout(5000)
    await tab.goto(pathToFileURL(page).href+'#planning')
    const text=sel=>tab.locator(sel).innerText()
    const upload=async(data,expected)=>{
      await tab.setInputFiles('#file',{name:'fixture.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(data))})
      await tab.waitForFunction(s=>document.getElementById('message').textContent.includes(s),expected)
    }
    const save=async()=>{
      const [download]=await Promise.all([tab.waitForEvent('download'),tab.click('#save')])
      const stream=await download.createReadStream()
      const chunks=[]
      for await (const c of stream) chunks.push(c)
      const data=kit.parse(Buffer.concat(chunks).toString('utf8'))
      await download.delete()
      return data
    }
    assert.equal(await text('#stage'),'Rascunho')
    assert.equal(await tab.locator('#cases details').count(),8)
    const blank=await save()
    assert(!blank.fisico && !blank.revisto)
    assert.equal(kit.evaluate(blank).observed,0)
    assert(await tab.locator('#planning').evaluate(el=>el.open))
    const planned=async n=>assert.equal(await text('#planCount'),n+' de 16 previstas')
    await planned(0)
    for (const [k] of kit.conditions) await tab.check('#plan-'+k)
    await tab.selectOption('#route-android','computador')
    await tab.selectOption('#route-ios','publico')
    await planned(0)
    assert.match(await text('#result-ios'),/Pare/)
    await tab.selectOption('#route-android','wifi')
    await planned(7)
    assert(await tab.locator('#plan-android').isDisabled())
    await tab.selectOption('#route-ios','ambas')
    await planned(14)
    await tab.check('#plan-ios')
    await planned(15)
    await tab.selectOption('#route-android','ambas')
    await tab.check('#plan-android')
    await planned(16)
    await tab.uncheck('#plan-sala')
    await planned(0)
    await tab.check('#plan-sala')
    await tab.selectOption('#route-ios','wifi')
    await tab.selectOption('#route-ios','ambas')
    assert(!await tab.locator('#plan-ios').isChecked())
    await planned(15)
    assert.deepEqual(await save(),blank)
    await tab.click('#resetPlan')
    await planned(0)
    await tab.evaluate(()=>document.querySelectorAll('details').forEach(el=>{el.open=true}))
    for (const [width,height] of [[320,680],[390,844],[844,390],[1366,768]]) {
      await tab.setViewportSize({width,height})
      assert(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
        [...document.querySelectorAll('select,input:not([type=file])')].every(e=>
          e.getBoundingClientRect().right<=innerWidth+1)))
    }
    await tab.setViewportSize({width:390,height:844})
    await tab.selectOption('#plataforma',kit.fields[0][2][0])
    await tab.selectOption('#mesa-estado','Conforme')
    assert.equal(await text('#tag-mesa'),'Falta medir')
    await tab.fill('#mesa-abertura','4')
    const draft=await save()
    assert.equal(kit.evaluate(draft).observed,1)
    await tab.click('#clear')
    assert.equal(await text('#count'),'0 / 8')
    await upload(draft,'Ficha importada')
    assert.equal(await text('#count'),'1 / 8')
    await upload({...sample(),nome:'Demo'},'Importação recusada')
    assert.equal(await text('#count'),'1 / 8')
    await upload(sample(1),'Ficha importada')
    assert.equal(await text('#stage'),'Ficha completa')
    assert.deepEqual(JSON.parse(JSON.stringify(await save())),sample(1))
    await tab.fill('#privado-indevidas','2')
    assert.equal(await text('#stage'),'Rever valores')
    assert(!(await tab.locator('#checked').isChecked()))
    await tab.selectOption('#privado-estado','Desvio')
    await tab.selectOption('#privado-motivo','Exposição de dados')
    const failed=await save()
    assert.equal(kit.evaluate(failed).failed,1)
    assert.equal(kit.evaluate(failed).complete,false)
    for (const [pair,expected] of [[[sample(),sample(1)],'Par completo'],[[sample(),failed],'Rever o par']]) {
      await tab.setInputFiles('#pair',pair.map((data,i)=>({name:'fixture-'+i+'.json',
        mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})))
      await tab.waitForFunction(s=>document.getElementById('pairReport').textContent.includes(s),expected)
    }
    assert.equal(await text('#stage'),'Desvio registado')
    assert.equal(errors,0)
    assert.equal(requests,0)
    await context.close()
    console.log('PASS · Preparação sem gravação, quatro larguras, rascunho, retoma, desvio, importação, exportação e zero pedidos externos. Apenas Chromium local.')
  } finally { await browser.close() }
}
test().catch(error=>{console.error(error.message);process.exitCode=1})
