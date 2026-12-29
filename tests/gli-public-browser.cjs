// Fresh, offline Next build. The anonymous browser has no account or service key.
const { chromium } = require(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
const { prepare, serve, stop, clean, inventory } = require('./local-browser.cjs')
const assert = require('node:assert/strict')
const checks = [
  ['/', /verificação de identidade/i],
  ['/p/kyc', /não recebe documentos/i],
  ['/p/deposito-saque', /sem enviar o BI/i],
  ['/p/regulamento', /60–60 é empate/i],
  ['/p/termos', /mesa em espera é cancelada/i],
  ['/p/jogo-responsavel', /todos recuperam a entrada/i],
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
        assert.match(await page.locator('main').textContent(),pattern)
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
