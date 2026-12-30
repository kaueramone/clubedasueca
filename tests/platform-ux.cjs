const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { renderToStaticMarkup } = require('react-dom/server')

// Render the real server components against deterministic read-only fixtures.
function load(file, imports = {}, globals = {}) {
    const box = {
        exports: {}, URLSearchParams, process: { env: { PLATFORM_MODE: 'PRE_LICENSE' } }, ...globals,
        require(name) {
            if (name in imports) return imports[name]
            if (['react', 'react/jsx-runtime', 'lucide-react'].includes(name)) return require(name)
            if (name === 'next/link') return { default: ({ prefetch, ...props }) => require('react').createElement('a', props) }
            if (name === 'server-only') return {}
            throw Error('Unexpected import: ' + name)
        },
    }
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions }).outputText, box)
    return box.exports
}

async function checkResume() {
    // Deterministic mobile network: WebSocket status, HTTP replies and foreground
    // events advance independently. No external connection or wall-clock sleeps.
    const listeners = new Map(), timers = new Map(), channels = []
    const effects = [], states = [], refs = [], reads = []
    let now = 0, timerId = 0, activeContact = null, walletSignal
    const target = {
        addEventListener(name, fn) { listeners.set(name, fn) },
        removeEventListener(name, fn) { if (listeners.get(name) === fn) listeners.delete(name) },
    }
    const globals = {
        AbortController, navigator: { onLine: true }, document: { ...target, hidden: false },
        window: { ...target,
            setTimeout(fn, ms) { timers.set(++timerId, { fn, at: now+ms }); return timerId },
            clearTimeout(id) { timers.delete(id) },
        },
    }
    const flush = () => new Promise(setImmediate)
    function advance(ms) {
        const end = now + ms
        for (;;) {
            const [id, timer] = [...timers].sort((a,b) => a[1].at-b[1].at)[0] || []
            if (!timer || timer.at > end) break
            now = timer.at
            timers.delete(id)
            timer.fn()
        }
        now = end
    }
    const resume = () => {
        for (const name of ['focus', 'online', 'visibilitychange', 'pageshow']) listeners.get(name)?.({persisted:true})
        advance(150)
    }
    const React = require('react')
    const react = {
        ...React,
        useState(value) {
            const i = states.push(typeof value === 'function' ? value() : value === null ? activeContact : value) - 1
            return [states[i], next => {
                const old = states[i], value = typeof next === 'function' ? next(old) : next
                // Effect events see the latest rendered rows between fake network callbacks.
                if (Array.isArray(old) && Array.isArray(value)) old.splice(0,old.length,...value)
                else states[i] = value
            }]
        },
        useRef(current) { const ref = { current }; refs.push(ref); return ref },
        useEffect: effect => effects.push(effect), useEffectEvent: fn => fn,
    }
    const read = key => new Promise((resolve,reject) => reads.push({ key, resolve, reject }))
    const pending = () => reads.map(request => request.key)
    async function reply(key,value) {
        const position = reads.findIndex(r=>r.key===key)
        assert.notEqual(position,-1,'expected pending read of '+key)
        const [request] = reads.splice(position,1)
        if (value instanceof Error) request.reject(value)
        else request.resolve(value)
        await flush()
    }
    const supabase = {
        auth: { getSession: async () => ({ data: { session: {} } }) },
        channel(name) {
            const channel = {
                name,
                on(kind, filter, callback) { this.emit = row => callback({new:row}); return this },
                subscribe(callback) {
                    assert.equal(typeof callback, 'function')
                    this.status = callback
                    channels.push(this)
                    return this
                },
            }
            return channel
        },
        removeChannel(channel) { channel.removed = true },
        from(table) {
            assert.equal(table, 'wallets')
            return { select() { return this }, eq(field, id) { assert.equal(id, 'self'); return this },
                abortSignal(signal) { walletSignal = signal; return this }, maybeSingle: () => read('balance') }
        },
    }
    const imports = { react, '@/lib/supabase/client': { createClient: () => supabase } }
    const recovery = load('src/components/dashboard/dashboard-recovery.ts', {}, globals)
    const header = load('src/components/dashboard/header-balance.tsx', {
        ...imports, './dashboard-recovery': recovery,
    }, globals)
    header.BalanceProvider({ userId: 'self', initialBalance: 0 })
    const stopBalance = effects.pop()()
    const wallet = channels.at(-1)
    assert.equal(wallet.name, 'header-wallet-self')
    advance(899)
    assert.deepEqual(pending(), [], 'subscribe before reading the wallet')
    advance(1)
    assert.deepEqual(pending(), ['balance'], 'slow join has a bounded fallback')
    wallet.status('SUBSCRIBED')
    wallet.emit({user_id:'self',balance:60})
    wallet.emit({user_id:'self',balance:20})
    assert.deepEqual(pending(), ['balance'], 'no concurrent reads during mobile jitter')
    const pay = balance => reply('balance', {data:{balance}})
    await pay(12)
    assert.equal(states[0], 0, 'stale HTTP and out-of-order events never overwrite the balance')
    assert.deepEqual(pending(), ['balance'], 'one trailing read despite repeated events')
    await pay(60)
    assert.equal(states[0], 60)
    wallet.emit({user_id:'someone-else',balance:99})
    assert.deepEqual(pending(), [])
    advance(2400)
    await pay(52)
    assert.equal(states[0], 52, 'a dropped startup notification is recovered')
    advance(60000)
    assert.deepEqual(pending(), [], 'no background polling')
    globals.document.hidden = true
    resume()
    globals.document.hidden = false
    globals.navigator.onLine = false
    resume()
    assert.deepEqual(pending(), [])
    globals.navigator.onLine = true
    resume()
    assert.deepEqual(pending(), ['balance'], 'foreground burst is coalesced')
    wallet.status('CHANNEL_ERROR')
    wallet.status('SUBSCRIBED')
    await pay(5)
    assert.equal(states[0], 52)
    await pay(0)
    assert.equal(states[0], 0, 'a legitimate zero after reconnection is visible')
    resume()
    await reply('balance', new Error('simulated outage'))
    assert.equal(states[0], null, 'failed reads are not reported as zero')
    resume()
    stopBalance()
    assert.equal(walletSignal.aborted, true)
    assert.equal(wallet.removed, true)
    await pay(9)
    assert.equal(states[0], null)
    assert.equal(listeners.size, 0)
    assert.equal(timers.size, 0)

    const community = load('src/components/dashboard/community-feed.ts')
    const Chat = load('src/app/dashboard/chat/chat-ui.tsx', {
        ...imports, 'next/image': { default: 'img' }, './actions': { getDirectMessages: read },
        '@/components/dashboard/dashboard-recovery': recovery,
        '@/components/dashboard/community-feed': community,
    }, globals).default
    function open(id, isSupport=false) {
        activeContact = { id, username: id, isSupport }
        renderToStaticMarkup(React.createElement(Chat, { currentUser: { id: 'self' }, contacts: [activeContact], pendingRequests: [] }))
        return effects.pop()()
    }
    const message = (id, sender_id='b', time=1) => ({
        id, sender_id, receiver_id:'self', content:'test', created_at:new Date(time*1000).toISOString(),
    })
    const ids = () => Array.from(states.filter(Array.isArray).at(-1), row=>row.id)
    const stopA = open('a')
    const first = channels.at(-1)
    assert.deepEqual(pending(), [])
    first.status('SUBSCRIBED')
    stopA()
    const stopB = open('b')
    const current = channels.at(-1)
    assert.deepEqual(pending(), ['a'], 'contact change starts a fresh subscription')
    current.status('SUBSCRIBED')
    first.emit(message('wrong','a'))
    first.status('SUBSCRIBED')
    current.emit(message('wrong','a'))
    current.emit({...message('wrong'),receiver_id:'someone-else'})
    current.emit(message('3','b',3))
    current.emit(message('2'))
    current.emit(message('2'))
    assert.deepEqual(pending(), ['a','b'])
    await reply('b', [message('2'),message('1'),message('wrong','a')])
    await reply('a', [message('wrong','a')])
    assert.deepEqual(ids(), ['1','2','3'], 'arrival during the read survives once and ordering is stable')
    advance(2400)
    const recent = [message('1'),message('2'),message('3','b',3),message('4','b',4)]
    await reply('b', recent)
    assert.deepEqual(ids(), ['1','2','3','4'], 'startup recovery fills a missing insert')
    resume()
    current.status('TIMED_OUT')
    current.status('SUBSCRIBED')
    current.status('SUBSCRIBED')
    refs.at(-2).current() // Successful send during the mobile reconnect.
    assert.deepEqual(pending(), ['b'])
    await reply('b', [message('old')])
    assert.deepEqual(ids(), ['1','2','3','4'], 'late pre-reconnect read is ignored')
    assert.deepEqual(pending(), ['b'])
    current.emit(message('6','b',6))
    const sent = {...message('5','self',5),receiver_id:'b'}
    await reply('b', [...recent,sent])
    assert.deepEqual(ids(), ['1','2','3','4','5','6'])
    advance(2400)
    await reply('b', [...recent,sent,message('6','b',6)])
    advance(60000)
    assert.deepEqual(pending(), [])
    stopB()
    const count = channels.length
    const stopSupport = open('support',true)
    assert.equal(channels.length, count, 'support remains separate from private player channels')
    await reply('support', [message('ticket','support')])
    assert.deepEqual(ids(), ['ticket'])
    stopSupport()
    assert.equal(listeners.size, 0)
    assert.equal(timers.size, 0)

    const sameMillisecond = [{id:'a',created_at:'2026-01-01T00:00:00.001034Z'},
        {id:'z',created_at:'2026-01-01T00:00:00.001002+00:00'}]
    assert.deepEqual(sameMillisecond.sort(community.compareMessages).map(m=>m.id), ['z','a'])
    const { GlobalChat } = load('src/components/dashboard/global-chat.tsx', {
        ...imports, 'next/image': { default:'img' }, '@/lib/utils': {cn:()=>''},
        './dashboard-recovery': recovery, './community-feed': community,
        '@/features/global-chat/actions': { getGlobalMessages: () => read('feed') },
    },globals)
    GlobalChat({currentUserId:'self',currentUsername:'Test',currentAvatarUrl:null})
    const stopFeed = effects.pop()()
    await flush()
    const feed = channels.at(-1)
    assert.equal(feed.name,'global-chat')
    assert.deepEqual(pending(), [])
    feed.status('SUBSCRIBED')
    const post = (id,time) => ({...message(id,'self',time),user_id:'self',username:'Test'})
    await feed.emit(post('2',2))
    await feed.emit(post('2',2))
    await reply('feed',[post('1',1)])
    assert.deepEqual(ids(),['1','2'])
    advance(2400)
    await reply('feed',[post('1',1),post('2',2),post('3',3)])
    assert.deepEqual(ids(),['1','2','3'])
    resume()
    feed.status('CHANNEL_ERROR')
    feed.status('SUBSCRIBED')
    assert.deepEqual(pending(), ['feed'])
    await reply('feed',[post('old',1)])
    assert.deepEqual(ids(),['1','2','3'], 'the stale feed is ignored without clearing the display')
    await reply('feed',[post('4',4)])
    assert.deepEqual(ids(),['4'], 'a new authorised feed supersedes removed posts')
    stopFeed()
    assert.equal(listeners.size, 0)
    assert.equal(timers.size, 0)
    assert.deepEqual(pending(), [])
}

async function checkPrivateRedirects() {
    const { NextRequest, NextResponse } = require('next/server')
    let user = null
    const { updateSession } = load('src/lib/supabase/middleware.ts', {
        'next/server': { NextResponse },
        '@supabase/ssr': {
            createServerClient: (_url, _key, { cookies }) => ({
                auth: { getUser: async () => {
                    cookies.setAll([{ name: 'test-session', value: '', options: { maxAge: 0, path: '/' } }])
                    return { data: { user } }
                } },
            }),
        },
    })
    const origin = 'https://clubedasueca.co.mz'
    const request = url => updateSession(new NextRequest(origin+url))
    for (const route of ['/dashboard', '/admin', '/admin/audit', '/dashboard/history?ref=discard']) {
        const res = await request(route)
        assert.equal(res.status, 307)
        assert.equal(res.headers.get('Location'), origin+'/login')
        assert.match(res.headers.get('Cache-Control'), /no-store/)
        assert.match(res.headers.get('Set-Cookie'), /Max-Age=0/i)
    }
    for (const route of ['/demo', '/login', '/administrator', '/dashboard-help']) {
        assert.equal((await request(route)).status, 200)
    }
    user = { id: 'local-fixture' }
    assert.equal((await request('/dashboard')).status, 200)
    assert.equal((await request('/admin')).status, 200) // The admin layout checks role and MFA.
}

async function main() {
    await checkPrivateRedirects()
    await checkResume()
    const registered = load('src/lib/registration-consent.ts')
    const policy = load('src/lib/operational-policy.ts')
    const hand = load('src/components/sueca-hand.tsx')
    const redirect = url => { throw Error('Redirect ' + url) }
    const user = { id: 'user-id' }
    let active = null, balance = 0, stats = null
    let controls = { declared_country: 'MZ', terms_version: registered.REGISTRATION_TERMS_VERSION,
        excluded_until: null, server_now: '2026-10-12T12:00:00Z' }
    const supabase = {
        auth: { getUser: async () => ({ data: { user } }) },
        rpc: async name => {
            assert.equal(name, 'get_participation_controls')
            return { data: controls, error: !controls }
        },
        from(table) {
            assert.ok(['profiles', 'wallets', 'games'].includes(table))
            return {
                select(columns) { assert.ok(!columns.includes('*')); return this },
                eq(field, id) { assert.equal(id, user.id); if (table === 'games') assert.equal(field, 'game_players.user_id'); return this },
                in() { return this }, order() { return this }, limit(n) { assert.equal(n, 1); return this },
                single: async () => ({ data: table === 'profiles' ? { username: 'Teste', birth_date: '1980-01-01' } : { balance } }),
                maybeSingle: async () => ({ data: active }),
            }
        },
    }
    const shared = {
        '@/lib/operational-policy': policy, '@/components/sueca-hand': hand, 'next/navigation': { redirect },
        '@/lib/supabase/server': { createClient: async () => supabase },
    }
    const model = load('src/app/dashboard/dashboard-data.ts', { ...shared, '@/lib/registration-consent': registered })
    const { participationStatus } = model
    assert.equal(participationStatus(controls, true), 'ready')
    assert.equal(participationStatus(controls, false), 'suspended')
    assert.equal(participationStatus({ ...controls, declared_country: null }, true), 'confirm')
    assert.equal(participationStatus({ ...controls, terms_version: 'old' }, true), 'confirm')
    assert.equal(participationStatus({ ...controls, excluded_until: controls.server_now }, true), 'ready')
    assert.equal(participationStatus({ ...controls, excluded_until: 'invalid' }, true), 'unavailable')
    assert.equal(participationStatus({ ...controls, server_now: null }, true), 'unavailable')
    assert.equal(participationStatus(null, true), 'unavailable')
    const dashboard = load('src/app/dashboard/page.tsx', {
        ...shared, './dashboard-data': model,
        '@/components/dashboard/global-chat': { GlobalChat: () => null },
        '@/components/dashboard/banner-display': { BannerDisplay: () => 'banner-test' },
    }).default
    const home = async () => renderToStaticMarkup(await dashboard())
    assert.match(await home(), /Ver mesas online/)
    assert.match(await home(), /Consultar disponibilidade de créditos/)
    balance = null
    assert.equal((await model.dashboardAccount()).balance, null)
    assert.doesNotMatch(await home(), /Consultar disponibilidade de créditos/)
    active = { id: 'table-id', status: 'playing' }
    assert.match(await home(), /href="\/dashboard\/play\/table-id"/)
    controls = { ...controls, excluded_until: '2026-10-12T12:00:01Z' }
    const paused = await home()
    assert.match(paused, /Participação em pausa/)
    assert.doesNotMatch(paused, /Voltar à mesa|Ver mesas online|Adicionar créditos|Consultar disponibilidade de créditos|banner-test/)
    controls = { ...controls, excluded_until: null, terms_version: 'old' }
    assert.match(await home(), /Confirmar elegibilidade/)
    controls = null
    assert.match(await home(), /Participação por verificar/)

    const landing = load('src/app/page.tsx', {
        ...shared, '@/lib/institutional': load('src/lib/institutional.ts'), '@/lib/registration-consent': registered,
        'next/image': { default: () => null },
        './clube.module.css': { default: {} },
        '@/components/club/club-photo': { ClubPhoto: () => null },
        '@/components/club/trick-lesson': { TrickLesson: () => null },
        '@/features/game/components/card-art': { CardArt: () => null },
        '@/components/layout/global-footer': { GlobalFooter: () => null },
    }).default
    const request = params => landing({ searchParams: Promise.resolve(params) })
    await assert.rejects(request({ code: 'a&b' }), /callback\?code=a%26b/)
    await assert.rejects(request({ error: 'expired' }), /auth-code-error/)
    await assert.rejects(request({}), /Redirect \/dashboard/)
    supabase.auth.getUser = async () => ({ data: { user: null } })
    const lp = renderToStaticMarkup(await request({}))
    assert.match(lp, /href="\/demo".*Jogar sem conta.*href="\/register"/)
    assert.match(lp, /Maputo.*Lisboa/)
    assert.match(lp, /href="#clube"/)
    assert.match(lp, /licença ainda não foi concedida/)
    assert.match(lp, /18 anos/)
    assert.match(lp, /href="\/p\/jogo-responsavel"/)
    const referred = renderToStaticMarkup(await request({ ref: 'Fi-X_1' }))
    assert.equal(referred.match(/href="\/register\?ref=fi-x_1"/g)?.length, 3)
    assert.doesNotMatch(renderToStaticMarkup(await request({ ref: ['one', 'two'] })), /register\?ref=/)
    const registration = load('src/app/register/page.tsx', {
        'next/image': { default: () => null }, '@/lib/registration-consent': registered,
        '@/components/auth/register-form': load('src/components/auth/register-form.tsx', {
            '@/lib/registration-consent': registered, '@/app/auth/actions': {},
            './use-turnstile': { useTurnstile: () => ({ token: '' }) },
            '@/components/submit-button': { SubmitButton: () => null },
            react: { ...require('react'), useActionState: () => [{}, undefined] },
        }),
    }).default
    const signup = async ref => renderToStaticMarkup(await registration({ searchParams: Promise.resolve({ ref }) }))
    assert.match(await signup('Fi-X_1'), /name="refCode" value="fi-x_1"/)
    assert.doesNotMatch(await signup('xyz&next=/admin'), /name="refCode"/)

    const admin = load('src/app/admin/page.tsx', { ...shared,
        './actions': { getAdminStats: async () => stats },
        '@/components/admin/overview-controls': { RefreshOverview: () => null },
    }).default
    const general = async () => renderToStaticMarkup(await admin())
    assert.match(await general(), /role="alert"/)
    stats = { users: 0, active: 0, games: 12, waiting: 2, playing: 7, revenue: 0, balance: null }
    const partial = await general()
    assert.match(partial, /Indisponível/)
    assert.match(partial, />0<\/dd>/)
    assert.doesNotMatch(partial, /MZN|\bMT\b/)
    stats.balance = 200
    assert.doesNotMatch(await general(), /Indisponível|role="alert"/)
    const { mergeFeed, publicAuthorLookup } = load('src/components/dashboard/community-feed.ts')
    const messages = Array.from({ length: 14 }, (_, id) => ({ id: String(id), created_at: new Date(id * 1_000).toISOString() }))
    const feed = mergeFeed([messages[12]], [...messages].reverse())
    assert.equal(feed.length, 10)
    assert.equal(feed[0].id, '4')
    assert.equal(feed[9].id, '13')
    assert.equal(feed.filter(row => row.id === '12').length, 1)
    let queries = 0
    const lookup = publicAuthorLookup(async id => { queries++; return { username: id, avatar_url: null } })
    await Promise.all([lookup('a'), lookup('a'), lookup('b')])
    assert.equal(queries, 2, 'same-author lookups in flight share a single request')
    await lookup('a')
    assert.equal(queries, 3, 'no persistent profile cache')
    console.log('PASS platform UX: guest demo, redirects, age notice, pauses, table return, admin data gaps and simulated mobile recovery for balance and chats')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
