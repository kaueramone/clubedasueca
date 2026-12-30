// Real component and server actions with a deterministic clock and transport.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, imports = {}, globals = {}) {
    const box = { exports: {}, ...globals, require(name) {
        if (name in imports) return imports[name]
        if (['react/jsx-runtime','lucide-react'].includes(name)) return require(name)
        throw Error('Unexpected import: ' + name)
    } }
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions }).outputText, box)
    return box.exports
}

async function main() {
    const recipient = '10000000-0000-4000-8000-000000000001'
    const game = '20000000-0000-4000-8000-000000000002'
    const id = '30000000-0000-4000-8000-000000000003'
    let user = null, beta = true, data = {id}, error = null
    const calls = []
    const client = {
        auth: { getUser: async () => ({ data: { user } }) },
        rpc: async (name, args) => { calls.push([name, {...args}]); return { data, error } },
    }
    const actions = load('src/features/game/actions.ts', {
        '@/lib/supabase/server': { createClient: async () => client },
        'next/cache': {}, 'next/navigation': {},
        '@/lib/platform-mode': { assertBetaMode() { if (!beta) throw Error('pause') } },
    })
    const send = () => actions.sendTableInvite(game,recipient,'B')
    const reply = accept => actions.respondTableInvite(id,accept)
    assert((await send()).error && (await reply(true)).error)
    user = {id:recipient}
    beta = false
    assert((await send()).error && (await reply(true)).error)
    assert((await reply('true')).error)
    assert.equal(calls.length, 0)
    data = { state:'declined' }
    assert((await reply(false)).success, 'decline is still free during a pause')
    beta = true
    data = { id }
    assert((await send()).success)
    assert.deepEqual(calls.at(-1), ['send_table_invite',{p_game_id:game,p_to_user_id:recipient,p_team:'B'}])
    for(const state of ['expired','declined','unexpected']) {
        data = {state,game_id:game}
        assert((await reply(true)).error)
    }
    data = {state:'accepted',game_id:game}
    assert.equal((await reply(true)).gameId,game)
    assert.deepEqual(calls.at(-1), ['respond_table_invite',{p_invite_id:id,p_accept:true}])
    error = { code:'42501', message:'private' }
    assert.doesNotMatch((await reply(true)).error,/private/)
    error = null

    // The same server module submits cards. A late mobile request must carry
    // the exact original turn, without reading the server's *current* turn.
    calls.length = 0
    data = {success:true}
    for (const invalid of [undefined, null, '', 'now', '2026-12-29T11:00:45']) {
        assert((await actions.playCard(game,'clubs-2',invalid)).error)
    }
    assert.equal(calls.length,0)
    const turn = '2026-12-29T11:00:45.123456+00:00'
    assert((await actions.playCard(game,'clubs-2',turn)).success)
    assert.deepEqual(calls, [['process_play_card',{
        p_game_id:game,p_card:'clubs-2',p_acting_user_id:recipient,p_expected_turn:turn,
    }]])
    data = {error:'O turno mudou.'}
    assert.equal((await actions.playCard(game,'clubs-2',turn)).error,data.error)

    const listeners = new Map(), timers = new Map(), hints = new Map(), requests = [], routes = []
    const target = {
        addEventListener(name,fn) { listeners.set(name,fn) },
        removeEventListener(name,fn) { if (listeners.get(name) === fn) listeners.delete(name) },
    }
    let now = 0, serial = 0, status, closed = false
    const timer = (fn,ms) => { timers.set(++serial,{fn,ms}); return serial }
    const clear = key => timers.delete(key)
    const flush = () => new Promise(setImmediate)
    function fire(delay) {
        const [key,job] = [...timers.entries()].find(([,job]) => job.ms === delay) || []
        assert(job,'timer ' + delay)
        if (delay !== 500) timers.delete(key)
        job.fn()
    }
    const globals = {
        AbortController, navigator: {onLine:true}, document: {...target,hidden:false},
        clearTimeout: clear, performance: { now: () => now },
        window: {...target,setTimeout:timer,setInterval:timer,clearInterval:clear},
        Date: class extends Date {
            constructor(...args) { assert(args.length,'no device clock'); super(...args) }
            static now() { throw Error('device clock is not trusted') }
        },
    }
    const channel = {
        on(_,opts,notify) { hints.set(opts.event,notify); assert.equal(opts.filter,'to_user_id=eq.'+recipient); return channel },
        subscribe(callback) { status = callback; return channel },
    }
    const connection = {
        channel: () => channel, removeChannel: () => { closed = true },
        rpc(name) {
            assert.equal(name,'pending_table_invites')
            return { abortSignal(signal) {
                const request = {...Promise.withResolvers(),signal}
                requests.push(request)
                return request.promise
            } }
        },
    }
    // Render hooks with retained state and effect cleanup between synthetic events.
    const state = [], refs = [], effects = []
    let s,r,e
    const react = {
        useMemo: fn => fn(),
        useState(initial) {
            const index = s++
            if (!(index in state)) state[index] = initial
            return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
        },
        useRef(value) { return refs[r++] ??= {current:value} },
        useEffect(fn,deps) {
            const index = e++, prior = effects[index]
            if (prior && deps.every((dep,i) => dep === prior.deps[i])) return
            prior?.cleanup?.()
            effects[index] = {deps,cleanup:fn()}
        },
    }
    const decision = Promise.withResolvers()
    let submits = 0
    const { InviteNotification } = load('src/components/dashboard/invite-notification.tsx', {
        react, 'next/image': {default:'img'}, 'next/navigation': {useRouter: () => ({push:url=>routes.push(url)})},
        '@/lib/supabase/client': {createClient: () => connection},
        '@/features/game/actions': {respondTableInvite: async () => { submits++; return decision.promise }},
        '@/features/game/server-clock': load('src/features/game/server-clock.ts',{},globals),
        '@/features/game/settlement': load('src/features/game/settlement.ts',{},globals),
        '@/features/game/table-refresh': load('src/features/game/table-refresh.ts',{},globals),
    },globals)
    const inbox = InviteNotification({userId:recipient})
    function render() { s=r=e=0; return inbox.type(inbox.props) }
    const html = () => renderToStaticMarkup(render())
    function buttons(node) {
        if (Array.isArray(node)) return node.flatMap(buttons)
        if (!node?.props) return []
        return node.type === 'button' ? [node.props] : buttons(node.props.children)
    }
    const snapshot = (seconds,who='Maria') => ({
        data:{server_now:new Date(1000000+seconds*1000).toISOString(),
            invites:[{id,from_username:who,from_avatar:null,team:'B',stake:20,expires_at:new Date(1300000).toISOString()}]},
    })
    assert.equal(html(),'')
    const old = requests[0]
    globals.navigator.onLine=false
    listeners.get('offline')()
    assert(old.signal.aborted)
    globals.navigator.onLine=true
    listeners.get('online')()
    await flush()
    now=3000
    requests.at(-1).resolve(snapshot(100))
    await flush()
    old.resolve(snapshot(0,'Antigo'))
    await flush()
    assert.match(html(),/197 s/)
    assert.match(html(),/Maria/)
    assert.doesNotMatch(html(),/Antigo|MT/)
    assert.match(html(),/créditos de teste/)
    assert.match(html(),/32\.00 créditos.*20% do pote.*empate.*devolvida por inteiro/)
    assert.equal(timers.size,1,'no background network polling when synchronised')
    status('SUBSCRIBED')
    for(let i=0;i<30;i++) hints.get('INSERT')()
    fire(60)
    assert.equal(requests.length,3,'repeated notifications share one read')
    requests.at(-1).resolve(snapshot(298))
    await flush()
    const oldAccept = buttons(render())[1].onClick
    now+=2001
    await oldAccept()
    assert.equal(submits,0,'click guard also checks the actual instant between ticks')
    fire(500)
    assert.equal(html(),'')
    hints.get('UPDATE')()
    fire(60)
    const replacement = snapshot(301,'Rita')
    replacement.data.invites[0].id = '40000000-0000-4000-8000-000000000004'
    replacement.data.invites[0].expires_at = new Date(1600000).toISOString()
    requests.at(-1).resolve(replacement)
    await flush()
    const accept = buttons(render())[1].onClick
    const first = accept()
    await accept()
    assert.equal(submits,1,'duplicate taps are grouped')
    assert(buttons(render()).every(button=>button.disabled))
    decision.resolve({success:true,gameId:game})
    await first
    assert.deepEqual(routes,['/dashboard/play/'+game])
    assert.equal(html(),'')
    for(const effect of effects) effect.cleanup?.()
    await flush()
    assert(closed)
    assert.equal(timers.size,0)
    assert.equal(listeners.size,0)
    console.log('PASS invite client: authentication, authoritative RPCs, reconnect, late replies, expiry, tap guard and cleanup')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
