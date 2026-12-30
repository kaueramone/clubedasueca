// Fresh, offline Next build. The anonymous browser has no account or service key.
const { chromium } = require(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
const { prepare, serve, stop, clean, inventory } = require('./local-browser.cjs')
const assert = require('node:assert/strict')
const checks = [
  ['/', /segundo factor.*verificação de identidade.*dados e imagens fictícios/is],
  ['/p/kyc', /não envie documentos reais.*segundo factor.*revisão manual.*mesmo documento/is],
  ['/p/deposito-saque', /segundo factor.*documento aprovado.*sem enviar o BI/is],
  ['/p/regulamento', /60–60 é empate.*suspensão e anulação.*outro administrador/is],
  ['/p/termos', /segundo factor.*aprovação do documento.*mesa em espera é cancelada/is],
  ['/p/jogo-responsavel', /todos recuperam a entrada.*últimas 24 horas.*redução é imediata/is],
]
let stage = 'build'
async function main() {
  const dir = await prepare({quiet:true})
  let browser, app
  try {
    const build = inventory(dir)
    const placeholder = 'local-public-test'
    stage = 'start'
    app = await serve(dir,placeholder)
    browser = await chromium.launch({executablePath:process.env.SUECA_CHROMIUM || undefined,
      args:['--disable-background-networking','--disable-component-update','--disable-sync']})
    const viewports = [{width:360,height:800},{width:1366,height:768}]
    let checked = 0, denied = 0, errors = 0
    for(const viewport of viewports) {
      const context = await browser.newContext({viewport,serviceWorkers:'block'})
      await context.route('**/*',route=>{
        if(new URL(route.request().url()).origin === app.origin) return route.continue()
        denied++
        return route.abort()
      })
      await context.addInitScript(key=>{window.__localAnon=key},placeholder)
      const page = await context.newPage()
      page.on('pageerror',()=>{errors++})
      for(const [route,pattern] of checks) {
        stage = viewport.width+' '+route
        const response = await page.goto(app.origin+route,{waitUntil:'load',timeout:20000})
        assert.equal(response.status(),200)
        assert.equal(page.url(),app.origin+route)
        const content = await page.locator('main').textContent()
        assert.match(content,pattern)
        assert.doesNotMatch(content,/não recebe documentos|pode exigir verificação de identidade/i)
        if(route==='/p/kyc') {
          for(const href of ['/dashboard/limits','/dashboard/profile#documento','/demo'])
            assert.equal(await page.locator('main a[href="'+href+'"]').count(),1)
        }
        assert.equal(await page.locator('main h1').count(),1)
        assert(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth))
        assert.equal(errors,0)
        checked++
      }
      await context.close()
    }
    console.log(JSON.stringify({measuredAt:new Date().toISOString(),target:'local-next-public',
      environment:'temporary build, system fonts, anonymous placeholder, loopback only',
      browser:browser.version(),build,viewports,paths:checks.map(([path])=>path),
      checked,errors,blockedOutsideOrigin:denied},null,2))
  } finally {
    try { await browser?.close() } finally { try { await stop(app?.server) } finally { clean(dir) } }
  }
}
main().catch(e=>{console.error('FAIL gli-public-browser',stage,e.name,e.code||'');process.exitCode=1})
