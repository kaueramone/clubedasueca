// Disposable assessment sessions. The CLI accepts no URL, identity, token or account as input.
// Usage and scope in docs/gli/contas-avaliacao.md.
'use strict'
const {randomBytes}=require('node:crypto')
const {createClient}=require('@supabase/supabase-js')
const {createServerClient}=require('@supabase/ssr')
const {connect,localRead,options}=require('./local-supabase.cjs')
const {prepare,serve,stop,clean}=require('./local-browser.cjs')
const {currentCode}=require('./gli-load-mfa.cjs')

const api='http://127.0.0.1:56741'
const expiryMinutes=45
const names=['Jogador Um','Jogador Dois','Jogador Três','Jogador Quatro','Revisor Um','Revisor Dois']
const settings={...options,global:{fetch:localFetch}}
let stage='preflight'

function check(ok) { if(!ok) throw Error('Assessment precondition failed') }
async function data(request) {
  const {data,error}=await request
  check(!error)
  return data
}
function localFetch(input,init) {
  check(new URL(input.url??input).origin===api)
  return fetch(input,{...init,redirect:'error',signal:AbortSignal.timeout(15000)})
}
function email(batch,i) {
  return 'assessment-'+batch+'-'+i+'@example.invalid'
}
async function empty(sql) {
  const [record]=await sql`SELECT
    NOT EXISTS (SELECT FROM auth.users) AND NOT EXISTS (SELECT FROM public.profiles)
    AND NOT EXISTS (SELECT FROM public.games) AND NOT EXISTS (SELECT FROM storage.objects)
    AND EXISTS (SELECT FROM private.app_config WHERE mode='beta')
    AND to_regprocedure('public.review_identity_document(uuid,uuid,text)') IS NOT NULL
    AND to_regprocedure('public.get_player_limits()') IS NOT NULL
    AND to_regprocedure('public.admin_game_interruptions(uuid,integer)') IS NOT NULL
    AND to_regprocedure('public.fair_play_report(date,integer,text,jsonb)') IS NOT NULL
    AS ready`
  check(record.ready)
}
async function issue(sql,admin,login,batch) {
  await empty(sql)
  check(/^[0-9a-f]{24}$/.test(batch))
  const accounts=[]
  for(const [i,name] of names.entries()) {
    const credentials={email:email(batch,i),password:randomBytes(32).toString('hex')}
    const {user}=await data(admin.createUser({...credentials,email_confirm:true,
      app_metadata:{sueca_evaluation:batch},
      user_metadata:{birth_date:'1990-01-01',full_name:name}}))
    check(user?.id && user.email===credentials.email && user.app_metadata?.sueca_evaluation===batch)
    const session=await login(credentials)
    check(session?.user?.id===user.id && session.access_token && session.refresh_token)
    accounts.push({id:user.id,reviewer:i>=4,session})
  }
  const admins=accounts.filter(a=>a.reviewer).map(a=>a.id)
  await sql.begin(async tx=>{
    const raised=await tx`UPDATE public.profiles SET role='admin'
      WHERE id=ANY(${admins}::uuid[]) AND role='user' AND NOT is_banned RETURNING id`
    check(raised.length===2)
    const [roles]=await tx`SELECT count(*)::int AS total,
      count(*) FILTER(WHERE role='user')::int AS players,
      count(*) FILTER(WHERE role='admin')::int AS reviewers FROM public.profiles`
    check(roles.total===6 && roles.players===4 && roles.reviewers===2)
  })
  return accounts
}

// A marker in protected app_metadata ties cleanup to the exact synthetic batch.
// Never revoke by email prefix alone and never delete the audit trail.
async function revoke(sql,expected) {
  return sql.begin(async tx=>{
    const rows=await tx`SELECT id,email,raw_app_meta_data->>'sueca_evaluation' AS batch
      FROM auth.users ORDER BY email FOR UPDATE`
    if(!rows.length) return 0
    const batch=expected??rows[0].batch
    check(/^[0-9a-f]{24}$/.test(batch))
    const group=rows.filter(row=>row.batch===batch)
    check(group.length>0 && group.length<=names.length)
    for(const row of group) check(names.some((_,i)=>row.email===email(batch,i)))
    const ids=group.map(row=>row.id)
    await tx`UPDATE public.profiles SET role='user',is_banned=true WHERE id=ANY(${ids}::uuid[])`
    // Isolated project only. Revoke refresh grants and prevent any new login.
    await tx`UPDATE auth.users SET banned_until=timestamptz '2099-12-31 00:00:00+00'
      WHERE id=ANY(${ids}::uuid[])`
    await tx`DELETE FROM auth.sessions WHERE user_id=ANY(${ids}::uuid[])`
    const [result]=await tx`SELECT
      NOT EXISTS(SELECT FROM public.profiles WHERE id=ANY(${ids}::uuid[]) AND (role<>'user' OR NOT is_banned))
      AND NOT EXISTS(SELECT FROM auth.sessions WHERE user_id=ANY(${ids}::uuid[]))
      AND NOT EXISTS(SELECT FROM auth.users WHERE id=ANY(${ids}::uuid[]) AND (banned_until IS NULL OR banned_until<=now()))
      AS closed`
    check(result.closed)
    return ids.length
  })
}
async function sessionFor(anonKey,credentials) {
  const client=createClient(api,anonKey,settings)
  const {session}=await data(client.auth.signInWithPassword(credentials))
  check((await data(client.auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel==='aal1')
  check((await data(client.rpc('is_admin')))===false)
  await data(client.rpc('confirm_demo_eligibility',{p_country:'MZ',p_accept_terms:true}))
  return session
}
async function openContext(browser,origin,anonKey,account,manual) {
  const cookies=new Map()
  const auth=createServerClient(api,anonKey,{global:{fetch:localFetch},cookies:{
    getAll:()=>[...cookies].map(([name,value])=>({name,value})),
    setAll:items=>items.forEach(item=>cookies.set(item.name,item.value)),
  }}).auth
  const {access_token,refresh_token}=account.session
  const restored=await data(auth.setSession({access_token,refresh_token}))
  check(restored.user.id===account.id && cookies.size)
  const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,viewport:{width:1250,height:840}})
  context.setDefaultTimeout(20000)
  await context.addCookies([...cookies].map(([name,value])=>({name,value,url:origin})))
  await context.addInitScript(({target,key})=>{
    if(location.origin===target) window.__localAnon=key
  },{target:origin,key:anonKey})
  await context.route('**/*',route=>{
    const target=new URL(route.request().url()).origin
    return target===origin || target===api ? route.continue() : route.abort()
  })
  await context.routeWebSocket('**/*',socket=>
    new URL(socket.url()).origin===api.replace('http:','ws:') ? socket.connectToServer() : socket.close())
  const page=await context.newPage()
  const path=account.reviewer?'/dashboard/security':'/dashboard/limits'
  await page.goto(origin+path)
  await page.waitForFunction(()=>document.querySelector('dialog')?.matches(':modal'))
  const age=page.getByRole('button',{name:'Tenho 18 anos ou mais',exact:true})
  await age.click()
  await age.waitFor({state:'hidden'})
  const start=page.getByRole('button',{name:'Configurar autenticador',exact:true})
  await start.waitFor()
  check(page.url()===origin+path)
  if(manual) return page
  const unavailable=await context.request.get(origin+'/api/profile/identity',{maxRedirects:0})
  check(unavailable.status()===403 && (await unavailable.json()).mfa===true)
  await start.click()
  const secret=await page.locator('details code').textContent()
  check(page.url()===origin+path)
  await page.getByLabel('Código do autenticador',{exact:true}).fill(await currentCode(secret))
  await page.getByRole('button',{name:account.reviewer?'Ativar MFA e entrar':'Confirmar código',exact:true}).click()
  if(account.reviewer) {
    await page.waitForURL(origin+'/admin')
    await page.goto(origin+'/admin/identity')
    check(page.url()===origin+'/admin/identity')
    await page.getByRole('heading',{name:'Revisão de documentos',exact:true}).waitFor()
  } else {
    await page.getByText('Segundo factor confirmado nesta sessão.',{exact:true}).waitFor()
    await page.goto(origin+'/admin/identity')
    await page.waitForURL(origin+'/dashboard')
    await page.goto(origin+'/dashboard/profile#documento')
    await page.locator('#documento').waitFor()
  }
  return page
}

// Exercise the real Next routes, RLS, Storage and the deposit. Never persist the test
// image, cookies, signed URLs or responses outside the disposable services.
async function documentCheck({sql,anonKey,origin,pages,accounts}) {
  const [player,peer,,,reviewer]=pages
  const user=accounts[0].id
  const endpoint=origin+'/api/profile/identity'
  const wallet=origin+'/dashboard/wallet/deposit'
  const button=(page,name)=>page.getByRole('button',{name,exact:true})
  const balance=async()=>(await sql`select balance::float from public.wallets where user_id=${user}`)[0].balance
  const actor=createServerClient(api,anonKey,{global:{fetch:localFetch},cookies:{
    getAll:async()=>(await player.context().cookies(origin)).map(({name,value})=>({name,value})),
    setAll:()=>{throw Error('Unexpected refresh')},
  }})
  const blocked=async()=>{
    const result=await actor.rpc('process_deposit',{p_user_id:user,p_amount:50})
    check(result.error?.message?.startsWith('IDENTITY_REQUIRED:') && await balance()===100)
  }
  const submit=async(page,method,name)=>{
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===endpoint && r.request().method()===method),
      button(page,name).click(),
    ])
    if(!response.ok()){
      const {error}=await response.json().catch(()=>({}))
      const reasons=['Origem inválida.','Envio inválido.','Serviço temporariamente indisponível.',
        'Use imagens JPEG legíveis entre 200 e 2200 píxeis por lado, até 2 MB cada.',
        'Não foi possível confirmar o envio. Atualize a página antes de tentar novamente.']
      stage+=' HTTP '+response.status()+' '+(reasons.includes(error)?error:'')
    }
    check(response.ok() && response.headers()['cache-control']?.includes('no-store'))
    return response.json()
  }
  stage='credit-before-submission'
  check((await data(actor.auth.getUser())).user.id===user)
  check((await data(actor.auth.mfa.getAuthenticatorAssuranceLevel())).currentLevel==='aal2')
  await blocked()
  stage='submit-synthetic-image'
  const photo=await require('sharp')({create:{width:720,height:480,channels:3,background:'#174132'}})
    .composite([{input:Buffer.from('<svg width="720" height="480" xmlns="http://www.w3.org/2000/svg"><g fill="white"><circle cx="130" cy="210" r="48"/><ellipse cx="130" cy="316" rx="84" ry="48"/><text x="255" y="185" font-size="32">TESTE LOCAL</text><text x="255" y="240" font-size="26">Jogador Um · TESTE0001</text><text x="255" y="284" font-size="22">1990-01-01 · 2099-12-31</text><text x="80" y="430" font-size="26">SEM VALOR DOCUMENTAL</text></g></svg>')}])
    .jpeg().toBuffer()
  const section=player.locator('#documento')
  await section.locator('select').selectOption('passport')
  for(const [name,value] of Object.entries({full_name:names[0],document_number:'TESTE0001',
    country:'MOZ',birth_date:'1990-01-01',expiry_date:'2099-12-31'}))
    await section.locator('input[name="'+name+'"]').fill(value)
  await section.locator('#bi-front').setInputFiles({name:'teste.jpg',mimeType:'image/jpeg',buffer:photo})
  await section.locator('input[type="checkbox"]').check()
  check((await submit(player,'POST','Enviar para análise')).saved===true)
  await section.getByText(/^Em análise ·/).waitFor()
  stage='pending-and-private'
  await blocked()
  const denied=await peer.context().request.get(endpoint+'?userId='+encodeURIComponent(user),{maxRedirects:0})
  check(denied.status()===403)
  await player.goto(wallet)
  await player.getByRole('link',{name:'Ver documento',exact:true}).waitFor()
  check(!await player.locator('#amount').count())
  stage='independent-decision'
  await reviewer.goto(origin+'/admin/identity')
  await button(reviewer,'Abrir pedido').click()
  await reviewer.getByText('TESTE0001',{exact:true}).waitFor()
  await reviewer.waitForFunction(()=>document.querySelector('img[alt="Frente do documento"]')?.naturalWidth>=200)
  await reviewer.getByLabel(/^Decisão/).selectOption('confirmed')
  const decision=reviewer.locator('form').filter({has:button(reviewer,'Registar decisão')})
  await decision.locator('input[type="checkbox"]').check()
  check((await submit(reviewer,'PATCH','Registar decisão')).reviewed===true)
  await reviewer.getByText('Decisão registada.',{exact:true}).waitFor()
  const [record]=await sql`select review_status,reviewed_by,photo_present,authenticity_verified,source
    from public.profile_identity_documents where user_id=${user}`
  check(record.review_status==='approved' && record.reviewed_by===accounts[4].id &&
    record.photo_present===true && record.authenticity_verified===false && record.source==='manual_submission')
  stage='credit-after-approval'
  await player.goto(origin+'/dashboard/profile#documento')
  await section.getByText(/^Aprovado ·/).waitFor()
  await player.goto(wallet)
  await player.locator('#amount').fill('50')
  await button(player,'Adicionar gratuitamente').click()
  await player.getByText('Créditos de teste adicionados. Não houve cobrança.',{exact:true}).waitFor()
  check(await balance()===150)
  const [{deposits}]=await sql`SELECT count(*)::int deposits FROM public.transactions t JOIN public.wallets w
    ON t.wallet_id=w.id WHERE w.user_id=${user} AND t.type='deposit' AND t.amount=50`
  check(deposits===1)
  return {aal1Denied:true,syntheticDocument:true,peerDenied:true,creditDenials:2,
    independentApproval:true,authenticityVerified:false,demoCreditsAdded:50,depositCount:deposits}
}

async function run(mode) {
  check(['open','manual','check','revoke'].includes(mode) && process.argv.length===3)
  const config=localRead('caso/supabase/config.toml')
  const totp=config.split('[auth.mfa.totp]')[1]?.split(/\r?\n\[/)[0]??''
  check(/^enroll_enabled = true\r?$/m.test(totp) && /^verify_enabled = true\r?$/m.test(totp))
  const {sql,url,anonKey,serviceKey}=connect()
  const batch=randomBytes(12).toString('hex')
  let browser,server,dir,lock,started=false,revoked=0,document
  let finish
  const complete=new Promise(resolve=>{finish=resolve})
  let cancelled=false
  const interrupt=()=>{cancelled=true;finish()}
  process.once('SIGINT',interrupt)
  process.once('SIGTERM',interrupt)
  try {
    check(url===api && [].concat(sql.options.host).every(host=>host==='127.0.0.1'))
    if(mode==='revoke') return {mode,revoked:await revoke(sql)}
    lock=await sql.reserve()
    const [{ok}]=await lock`select pg_try_advisory_lock(146274824, 8234067) ok`
    check(ok)
    await empty(sql)
    const chromium=require(process.env.SUECA_PLAYWRIGHT || 'playwright-core').chromium
    stage='temporary-build'
    dir=await prepare({quiet:true})
    check(!cancelled)
    const instance=await serve(dir,anonKey,{cronSecret:randomBytes(32).toString('hex'),serviceKey})
    server=instance.server
    check(new URL(instance.origin).hostname==='127.0.0.1')
    // NextURL canonicalizes loopback literals to localhost. Use this same
    // browser origin for cookies and requests. Leave the API origin check intact.
    const origin=instance.origin.replace('://127.0.0.1:', '://localhost:')
    const env=Object.fromEntries(['PATH','SystemRoot','TEMP','TMP','HOME','USERPROFILE','LOCALAPPDATA',
      'APPDATA','DISPLAY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
    browser=await chromium.launch({headless:mode==='check',env,executablePath:process.env.SUECA_CHROMIUM || undefined,
      args:['--disable-background-networking','--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
    browser.once('disconnected',finish)
    server.once('exit',finish)
    check(!cancelled)
    stage='synthetic-accounts'
    started=true
    const admin=createClient(api,serviceKey,settings).auth.admin
    const accounts=await issue(sql,admin,c=>sessionFor(anonKey,c),batch)
    const pre=await sql`select count(*)::int n from auth.mfa_factors`
    check(pre[0].n===0)
    const pages=[]
    for(const [index,account] of accounts.entries()) {
      check(!cancelled)
      stage='isolated-context-'+(index+1)
      pages.push(await openContext(browser,origin,anonKey,account,mode==='manual'))
    }
    if(mode!=='manual') {
      const [{verified}]=await sql`SELECT count(DISTINCT user_id)::int verified FROM auth.mfa_factors
        WHERE user_id=ANY(${accounts.map(a=>a.id)}::uuid[]) AND factor_type='totp' AND status='verified'`
      check(verified===6)
    }
    if(mode==='check') document=await documentCheck({sql,anonKey,origin,pages,accounts})
    else {
      stage='assisted-session'
      console.log('Quatro jogadores e dois revisores fictícios. Use apenas anexos de teste. Ctrl+C para terminar.')
      console.log('A sessão assistida termina automaticamente em '+expiryMinutes+' minutos.')
      const timer=setTimeout(finish,expiryMinutes*60000)
      try { await complete } finally { clearTimeout(timer) }
    }
  } finally {
    try {
      await browser?.close().catch(()=>{})
      try { await stop(server) } finally { if(started) revoked=await revoke(sql,batch) }
    } finally {
      lock?.release()
      await sql.end({timeout:5})
      if(dir) clean(dir)
      process.removeListener('SIGINT',interrupt)
      process.removeListener('SIGTERM',interrupt)
    }
  }
  check(revoked===6)
  return {mode,target:'loopback',players:4,reviewers:2,automaticTotp:mode!=='manual',revoked,document}
}

if(require.main===module) run(process.argv[2]).then(report=>console.log(JSON.stringify(report))).catch(error=>{
  const line=[...(error.stack||'').matchAll(/gli-evaluation\.cjs:(\d+)/g)].find(m=>Number(m[1])>20)?.[1]??'?'
  console.error('Avaliação interrompida em '+stage+' (linha '+line+'). Verifique a revogação e encerre a instância descartável.')
  process.exitCode=1
})
module.exports={empty,issue,revoke,localFetch}
