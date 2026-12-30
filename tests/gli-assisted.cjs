// Opt-in local exercise. No session files, traces, snapshots, QR codes or account IDs in the report.
const { randomBytes, randomUUID, createHmac } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const { createClient } = require('@supabase/supabase-js')
const { createServerClient } = require('@supabase/ssr')
const { connect, options } = require('./local-supabase.cjs')
const { prepare, serve, stop, clean, inventory } = require('./local-browser.cjs')
const finishGame = require('./local-deadline.cjs')
const api = 'http://127.0.0.1:56741'
const enrolled = process.env.SUECA_ASSISTED_ENROLLED === '1'
let step = 'preflight'
const stages = []
function stage(name) {
  step = name
  stages.push({ name, startedAt: new Date().toISOString() })
}
function check(ok) { if (!ok) throw Error('check failed') }
async function data(request) {
  const { data, error } = await request
  check(!error)
  return data
}
function localFetch(input, init) {
  check(new URL(input.url ?? input).origin === api)
  return fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
}
async function fixture({ sql, url, anonKey, serviceKey }) {
  check(url === api && [].concat(sql.options.host).every(host => host === '127.0.0.1'))
  const [initial] = await sql`select
    not exists(select from auth.users where email is null or email !~ '^gli-assisted-[a-f0-9]{12}-[0-4]@example[.]invalid$')
    and not exists(select from public.games where status in ('waiting','playing'))
    and exists(select from private.app_config where mode='beta') as ready`
  check(initial.ready)
  const settings = { ...options, global: { fetch: localFetch } }
  const creator = createClient(api, serviceKey, settings)
  const suffix = randomBytes(6).toString('hex')
  const accounts = []
  for (let i=0; i<5; i++) {
    const email = 'gli-assisted-' + suffix + '-' + i + '@example.invalid'
    const password = randomBytes(30).toString('hex')
    const { user } = await data(creator.auth.admin.createUser({ email, password, email_confirm: true,
      user_metadata: { birth_date: '1990-01-01', full_name: 'Demo ' + i } }))
    const client = createClient(api, anonKey, settings)
    let { session } = await data(client.auth.signInWithPassword({ email, password }))
    check(session.user.id === user.id)
    await data(client.rpc('confirm_demo_eligibility', { p_country:'MZ', p_accept_terms:true }))
    let factorSecret
    if (i===4 && enrolled) {
      stage('prepare-existing-factor-and-new-session')
      const factor = await data(client.auth.mfa.enroll({factorType:'totp',friendlyName:'Demo'}))
      factorSecret = factor.totp.secret
      await data(client.auth.mfa.challengeAndVerify({factorId:factor.id,code:await totp(factorSecret)}))
      check(!(await client.auth.signOut()).error)
      session = (await data(client.auth.signInWithPassword({email,password}))).session
      check(session.user.id === user.id)
    }
    accounts.push({ client, id:user.id, access_token:session.access_token, refresh_token:session.refresh_token, factorSecret })
  }
  const changed = await sql`update public.profiles set role='admin' where id=${accounts[4].id}
    and role='user' and not is_banned returning id`
  check(changed.length === 1)
  return accounts
}

// Only the freshly issued factor for the local synthetic administrator is used.
async function totp(secret) {
  check(/^[A-Z2-7]+=*$/.test(secret))
  const remaining = 30000 - Date.now() % 30000
  if (remaining < 5000) await wait(remaining + 500)
  const bits = Array.from(secret.replace(/=+$/, ''), c =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b,2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)))
  const digest = createHmac('sha1',key).update(counter).digest()
  key.fill(0)
  const value = digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff
  digest.fill(0)
  return String(value % 1000000).padStart(6,'0')
}

async function open(browser, origin, anonKey, account, metrics) {
  const cookies = new Map()
  const auth = createServerClient(api,anonKey,{ global:{ fetch:localFetch }, cookies:{
    getAll:() => [...cookies].map(([name,value]) => ({name,value})),
    setAll:items => items.forEach(item => cookies.set(item.name,item.value)),
  }}).auth
  const accountData = await data(auth.setSession({
    access_token:account.access_token, refresh_token:account.refresh_token,
  }))
  check(accountData.user.id === account.id && cookies.size)
  const context = await browser.newContext({ viewport:{width:1366,height:824}, serviceWorkers:'block' })
  context.setDefaultTimeout(18000)
  await context.addCookies([...cookies].map(([name,value])=>({name,value,url:origin})))
  await context.addInitScript(({target,key}) => {
    if (location.origin === target) window.__localAnon = key
  },{target:origin,key:anonKey})
  await context.route('**/*',route=>{
    const target = new URL(route.request().url()).origin
    if (target === origin || target === api) return route.continue()
    metrics.external++
    return route.abort()
  })
  await context.routeWebSocket('**/*',socket=>{
    if (new URL(socket.url()).origin === api.replace('http:','ws:')) return socket.connectToServer()
    metrics.external++
    return socket.close()
  })
  const page = await context.newPage()
  page.on('pageerror',()=>metrics.pageErrors++)
  page.on('dialog',async dialog=>{metrics.dialogs++;await dialog.dismiss().catch(()=>{})})
  await page.goto(origin+'/dashboard')
  await button(page,'Tenho 18 anos ou mais').click()
  await button(page,'Tenho 18 anos ou mais').waitFor({state:'hidden'})
  return page
}
const button = (page,name) => page.getByRole('button',{name,exact:true})
const shown = (page,text) => page.getByText(text,{exact:true}).first().waitFor()
async function status(page, value) {
  await page.waitForFunction(expected => {
    const select = document.querySelector('select[aria-label="Estado do chamado"]')
    return select && !select.disabled && select.value === expected
  }, value)
}
async function exercise({sql,anonKey}, origin, browser, accounts, game) {
  const metrics = { external:0, pageErrors:0, dialogs:0 }
  const [reporter, peer, admin] = await Promise.all(accounts.slice(2).map(
    account=>open(browser,origin,anonKey,account,metrics)))
  const subject = 'E07 · Rever uma vaza · ' + randomBytes(4).toString('hex')
  const message = 'Dúvida simulada sobre o lugar 1 na terceira vaza.'
  const answer = 'Revimos a vaza pública. Esta partida isolada não permite concluir conluio.'
  const second = 'Conferimos a ordem das jogadas e o resultado permanece inalterado.'
  const followup = 'Podem confirmar a ordem das jogadas dessa vaza?'
  const support = origin+'/dashboard/support'
  const desk = origin+'/admin/chat'
  stage('report-via-ui')
  await reporter.goto(support+'?mesa='+game)
  await shown(reporter,'Sem pedidos nesta página.')
  await reporter.locator('#subject').fill(subject)
  await reporter.locator('#message').fill(message)
  await button(reporter,'Abrir pedido').click()
  await reporter.locator('#open-ticket').waitFor()
  const rows = await data(accounts[2].client.from('live_conversations')
    .select('id,status').eq('game_id',game))
  check(rows.length === 1 && rows[0].status === 'waiting_agent')
  const ticket = rows[0].id
  const badge = 'Participação confirmada · Mesa '+game
  await shown(reporter,badge)
  await shown(reporter,message)
  const hidden = async actor => {
    for (const [table,field] of [['live_conversations','id'],['live_messages','conversation_id']]) {
      check((await data(actor.client.from(table).select('id').eq(field,ticket))).length === 0)
    }
  }
  stage('peer-denied')
  await peer.goto(desk)
  await peer.waitForURL(origin+'/dashboard')
  await peer.goto(support)
  await shown(peer,'Sem pedidos nesta página.')
  check(!(await peer.locator('body').innerText()).includes(subject))
  await hidden(accounts[3])
  stage('admin-aal1-denied')
  await admin.goto(desk)
  await admin.waitForURL(origin+'/dashboard/security')
  await shown(admin,'Segurança administrativa')
  check(!(await admin.locator('body').innerText()).includes(subject))
  check((await data(accounts[4].client.auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel==='aal1')
  check(await data(accounts[4].client.rpc('is_admin',{})) === false)
  await hidden(accounts[4])
  stage(enrolled ? 'admin-existing-factor-challenge' : 'admin-enrollment-and-aal2')
  if (!enrolled) await button(admin,'Configurar autenticador').click()
  const secret = enrolled ? accounts[4].factorSecret : await admin.locator('details code').textContent()
  await admin.locator('#mfa-code').fill(await totp(secret))
  await button(admin,enrolled ? 'Confirmar e entrar' : 'Ativar MFA e entrar').click()
  await admin.waitForURL(origin+'/admin')
  await shown(admin,'Visão geral')
  const [factor] = await sql`select count(*)::int as n from auth.mfa_factors
    where user_id=${accounts[4].id} and factor_type='totp' and status='verified'`
  check(factor.n === 1)
  stage('admin-overview')
  await button(admin,'Actualizar dados').click()
  await button(admin,'Actualizar dados').waitFor()
  const metric = async title=>admin.locator('dt').filter({hasText:title}).locator('+ dd').innerText()
  check(await metric('Em jogo') === '0' && await metric('Em espera') === '0')
  const [balance] = await sql`select (select sum(balance)::int from public.wallets) as wallets,
    (select coalesce(sum(amount),0)::int from public.house_revenue) as fees`
  for (const [name,n] of [['Créditos nas carteiras',balance.wallets],['Taxas simuladas acumuladas',balance.fees]]) {
    const expected = n.toLocaleString('pt-MZ',{minimumFractionDigits:2,maximumFractionDigits:2})
    check((await metric(name)).replace(/\s/g,'') === expected.replace(/\s/g,''))
  }
  stage('desk-lookup-ticket-and-table')
  await admin.goto(desk)
  const search = async id=>{
    await admin.locator('#support-reference').fill(id)
    await button(admin,'Procurar').click()
  }
  await shown(admin,subject)
  await search(randomUUID())
  await shown(admin,'Nenhuma conversa encontrada.')
  for (const id of [ticket,game]) {
    await search(id)
    await admin.getByText(subject,{exact:true}).first().click()
    await shown(admin,'Pedido '+ticket)
    await shown(admin,badge)
    await shown(admin,message)
  }
  const state = admin.getByLabel('Estado do chamado')
  const persistentStatus = async expected=>{
    const row = await data(accounts[2].client.from('live_conversations').select('status').eq('id',ticket).single())
    check(row.status === expected)
  }
  stage('premature-resolution-denied')
  await state.selectOption('active')
  await status(admin,'active')
  await state.selectOption('resolved')
  await admin.getByText(/Responda à última mensagem do jogador/).waitFor()
  await status(admin,'active')
  await persistentStatus('active')
  await button(admin,'Fechar aviso').click()
  const respond = async text=>{
    await admin.getByLabel('Resposta ao utilizador').fill(text)
    await button(admin,'Enviar').click()
    await shown(admin,text)
    await status(admin,'active')
    await state.selectOption('resolved')
    await status(admin,'resolved')
    await persistentStatus('resolved')
    await button(reporter,'Atualizar lista').click()
    await reporter.getByText(/· Resolvido ·/).waitFor()
    await shown(reporter,text)
  }
  stage('first-reply-and-resolution')
  await respond(answer)
  stage('same-ticket-reopened')
  await reporter.locator('textarea[name="reply"]').fill(followup)
  await button(reporter,'Enviar à equipa').click()
  await shown(reporter,followup)
  await persistentStatus('waiting_agent')
  await shown(admin,followup)
  await status(admin,'waiting_agent')
  stage('second-reply-and-reload')
  await respond(second)
  await reporter.reload()
  await reporter.getByText(subject,{exact:true}).click()
  await shown(reporter,'Pedido '+ticket)
  for (const text of [message,answer,followup,second]) await shown(reporter,text)
  await hidden(accounts[3])
  stage('ledger-and-message-counts')
  const [counts] = await sql`select
    (select count(*)::int from public.live_conversations where game_id=${game}) tickets,
    (select count(*)::int from public.live_messages where conversation_id=${ticket} and not is_bot) messages,
    (select count(*)::int from public.games where status in ('waiting','playing')) open,
    (select count(*)::int from public.wallets w where w.balance<>(select sum(amount)
      from public.transactions t where t.wallet_id=w.id)) mismatches,
    (select sum(balance)::int from public.wallets) wallets,
    (select coalesce(sum(amount),0)::int from public.house_revenue) fees`
  check(counts.messages===4 && counts.tickets===1 && !counts.open && !counts.mismatches)
  check(counts.wallets===balance.wallets && counts.fees===balance.fees)
  check(!metrics.external && !metrics.pageErrors && !metrics.dialogs)
  return {metrics,counts}
}

async function run() {
  check(process.argv.length===2 && process.env.SUECA_BROWSER_MOBILE !== '1')
  const chromium = require(process.env.SUECA_PLAYWRIGHT || 'playwright-core').chromium
  const ctx = connect()
  const {sql} = ctx
  let browser, dir, server
  try {
    stage('temporary-next-build')
    dir = await prepare({quiet:true})
    const build = inventory(dir)
    const instance = await serve(dir,ctx.anonKey,{cronSecret:randomBytes(32).toString('hex'),serviceKey:ctx.serviceKey})
    server = instance.server
    check(new URL(instance.origin).hostname==='127.0.0.1')
    browser = await chromium.launch({executablePath:process.env.SUECA_CHROMIUM,
      args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
    stage('five-synthetic-accounts')
    const accounts = await fixture(ctx)
    stage('four-player-rpc-game')
    let game
    const match = await finishGame({...ctx,accounts},{seatIndex:0,interrupt:async input=>{game=input.game}})
    check(game && !match.clock.overOneSecond)
    stage('three-isolated-browsers')
    const summary = await exercise(ctx,instance.origin,browser,accounts,game)
    return {passed:true,target:'local-supabase',measuredAt:new Date().toISOString(),
      browser:'Chromium '+browser.version(),next:require('next/package.json').version,build,stages,
      syntheticAccounts:5, browserContexts:3, gameTransport:'PostgREST', manual:match.manual, automatic:match.automatic,
      receipts:match.receipts, previouslyEnrolled:enrolled, adminAal1Denied:true, adminTotpVerified:true, adminAal2Allowed:true,
      peerHidden:true, searchByTicketAndGame:true, prematureResolutionDenied:true,
      resolvedTwice:true, reopenedSameTicket:true, historyAfterReload:true, ...summary}
  } finally {
    await browser?.close().catch(()=>{})
    await stop(server)
    if (dir) clean(dir)
    await sql.end({timeout:5})
  }
}
run().then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{
  console.error(JSON.stringify({passed:false,step,reason:error.name==='TimeoutError'?'timeout':'check failed'}))
  process.exitCode=1
})
