// Standalone visual and interaction checks. No registration, accounts or real game.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require(process.env.SUECA_PLAYWRIGHT || 'playwright-core')
const screens = [[390,844],[1366,800],[320,568],[768,1024],[844,390],[1024,768],[1440,900]]
const out = path.resolve(__dirname, '../output/gli')
async function run(origin, list = screens, prefix = 'local', setup) {
  fs.mkdirSync(out,{recursive:true})
  const browser = await chromium.launch({executablePath:process.env.SUECA_CHROMIUM || undefined,
    args:['--disable-background-networking','--disable-sync','--disable-component-update']})
  try {
    for (const [width,height] of list) {
      const touch = width < 1000
      const reduce = [320,844,1440].includes(width)
      const context = await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch,
        reducedMotion:reduce?'reduce':'no-preference',serviceWorkers:'block'})
      context.setDefaultTimeout(12000)
      if (setup) await setup(context)
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', e => errors.push(e.name))
      page.on('response', r => {if(r.status()>=400) errors.push([new URL(r.url()).pathname,r.status()])})
      await context.route('**/*',r=>{
        const req = r.request()
        return new URL(req.url()).origin===origin && req.method()==='GET' && !req.headers()['next-router-prefetch']
          ? r.continue() : r.abort()
      })
      const shot = async name => {
        await page.evaluate(()=>document.fonts.ready)
        if ([390,1366,320,768].includes(width)) {
          await page.screenshot({path:path.join(out,'clube-'+prefix+'-'+width+'-'+name+'.png')})
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+name+' '+width)
      }
      const press = async target => touch ? target.tap() : target.press('Enter')
      assert.equal((await page.goto(origin+'/')).status(),200)
      const gate = page.locator('dialog:modal')
      await gate.waitFor()
      assert.equal(await page.getByRole('main').count(),0)
      await page.waitForTimeout(reduce?0:680)
      await shot('gate')
      await press(gate.locator('button').first())
      await page.getByRole('main').waitFor()
      await page.locator('#welcome-title').waitFor()
      const motion = () => page.locator('main').evaluate(el=>el.getAnimations({subtree:true}).length)
      if (reduce) assert.equal(await motion(),0)
      else assert.ok(await motion()>0)
      await page.waitForTimeout(reduce?0:1200)
      await shot('hero')
      assert.ok(await page.evaluate(()=>{
        const cards = document.querySelector('main section a[href="#como-jogar"]')
        const label = document.querySelector('#welcome-title').previousElementSibling.getBoundingClientRect()
        const words = document.createRange()
        words.selectNodeContents(document.querySelector('#welcome-title').previousElementSibling.lastChild)
        const end = words.getBoundingClientRect().right
        return [...cards.children].every(el=>{
          const r = el.getBoundingClientRect()
          return r.top >= label.bottom || r.bottom <= label.top || r.left > end
        })
      }),'cards cover location '+width)
      const board = page.locator('[data-lesson]')
      await board.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      const dealt = board.locator('[data-dealt=true] button')
      for (const [i,[winner,points]] of [[2,25],[1,28],[3,24]].entries()) {
        await dealt.first().waitFor()
        assert.equal(await dealt.count(),4)
        if(!reduce) await page.waitForTimeout(900)
        if (!i) await shot('quiz')
        await press(dealt.nth(i===1?0:winner))
        const result = board.locator('[aria-live]')
        await result.getByText(new RegExp(points+' pontos')).waitFor()
        assert.ok(await dealt.nth(winner).getAttribute('data-result')==='winner')
        if (reduce) assert.equal(await motion(),0)
        if (i===2) assert.match(await result.innerText(),/2 em 3/)
        await press(board.locator('button').last())
      }
      await board.getByText('Vaza 1 de 3').waitFor()
      await page.locator('#clube').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await page.waitForFunction(()=>[...document.querySelectorAll('picture img')].every(img=>img.complete && img.naturalWidth))
      await shot('story')
      const faq = page.locator('#duvidas details')
      assert.equal(await faq.count(),7)
      await press(faq.nth(1).locator('summary'))
      await press(faq.nth(3).locator('summary'))
      await faq.nth(3).locator('p').waitFor()
      assert.equal(await page.locator('#duvidas details[open]').count(),1)
      assert.deepEqual(errors,[])
      await context.close()
      console.log('PASS',width,height,reduce?'reduced':'motion',touch?'touch':'keyboard')
    }
  } finally {await browser.close()}
}
async function local() {
  const {prepare,serve,stop,clean}=require('./local-browser.cjs')
  const dir=await prepare({quiet:true})
  let app
  try {
    app=await serve(dir,'local-public-test')
    await run(app.origin,undefined,'local',ctx=>ctx.addInitScript(()=>{window.__localAnon='local-public-test'}))
  } finally {await stop(app?.server);clean(dir)}
}
if (require.main===module) local().catch(e=>{console.error(e);process.exitCode=1})
module.exports={run}
