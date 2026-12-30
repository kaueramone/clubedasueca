const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')
const { renderToStaticMarkup } = require('react-dom/server')

function load(file, imports, globals) {
    const box = { exports: {}, FormData, ...globals, require(name) {
        if (name in imports) return imports[name]
        if (['react/jsx-runtime', 'lucide-react'].includes(name)) return require(name)
        throw Error('Unexpected import: ' + name)
    } }
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions }).outputText, box)
    return box.exports
}

async function main() {
    const id = 'a0a00000-0000-4000-8000-000000000001'
    const game = 'b0b00000-0000-4000-8000-000000000002'
    const offered = {
        state: 'offered', id, host: 'Teste', occupied: 2, stake: 50,
        server_now: '2026-10-12T08:00:25Z', expires_at: '2026-10-12T08:01:00Z',
    }
    let beta = true, user = { id: 'fixture' }, data = offered, error = null
    const calls = [], revalidations = []
    const client = {
        auth: { getUser: async () => ({ data: { user } }) },
        rpc: async (...args) => { calls.push(JSON.stringify(args)); return { data, error } },
    }
    const actions = load('src/app/dashboard/play/random-table-action.ts', {
        '@/lib/platform-mode': { assertBetaMode() { if (!beta) throw Error('paused') } },
        '@/lib/supabase/server': { createClient: async () => client },
        'next/cache': { revalidatePath: path => revalidations.push(path) },
        'next/navigation': { redirect: url => { throw Object.assign(Error('redirect'), { url }) } },
    })
    const submit = (choice, offer, extra) => {
        const form = new FormData()
        if (choice) form.set('choice', choice)
        if (offer) form.set('offer', offer)
        if (extra) form.append(...extra)
        return actions.randomTableAction({ state: 'idle' }, form)
    }
    for (const invalid of [[], ['accept'], ['accept', 'invalid'], ['maybe', id], ['request', id],
        ['decline', id, ['choice', 'accept']], ['accept', id, ['offer', game]]]) {
        assert.equal((await submit(...invalid)).state, 'error')
    }
    beta = false
    assert.equal((await submit('accept', id)).state, 'error')
    beta = true
    user = null
    assert.equal((await submit('request')).state, 'error')
    assert.equal(calls.length, 0)
    user = { id: 'fixture' }
    const proposal = await submit('request')
    assert.equal(calls.at(-1), JSON.stringify(['random_table']))
    assert.equal(proposal.state, 'offered')
    assert.equal(proposal.remainingMs, 35000, 'a pending offer keeps the original server deadline')
    for (const server_now of [null, undefined, 'invalid']) {
        data = { ...offered, server_now }
        assert.equal((await submit('request')).state, 'error', 'missing database clock is not replaced by the application clock')
    }
    data = { ...offered, expires_at: offered.server_now }
    assert.equal((await submit('request')).state, 'expired')
    data = { ...offered, stake: -1 }
    assert.equal((await submit('request')).state, 'error')
    for (const state of ['empty', 'limited']) {
        data = { state }
        assert.equal((await submit('request')).state, state)
    }
    for (const state of ['expired', 'unavailable', 'declined']) {
        data = { state, game_id: game }
        assert.equal((await submit('decline', id)).state, state)
        assert.equal(calls.at(-1), JSON.stringify(['random_table', { p_offer: id, p_accept: false }]))
    }
    error = { code: '42501', message: 'private server detail' }
    assert.doesNotMatch((await submit('accept', id)).message, /private server detail/)
    error = { code: 'network' }
    const retry = await submit('accept', id)
    assert.equal(retry.retry.id, id)
    assert.equal(retry.retry.choice, 'accept')
    error = null
    data = { state: 'accepted', game_id: '../other' }
    assert.equal((await submit('accept', id)).state, 'error')
    data = { state: 'accepted', game_id: game }
    assert.equal((await submit('decline', id)).state, 'alreadyAccepted')
    assert.equal((await submit('request')).state, 'error')
    assert.equal(revalidations.length, 0)
    for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(submit('accept', id, ['gameId', 'ignored']), e => e.url === '/dashboard/play/' + game)
        assert.equal(calls.at(-1), JSON.stringify(['random_table', { p_offer: id, p_accept: true }]))
    }
    assert.equal(revalidations.length, 2)

    let result = { state: 'idle' }, pending = false, now = 0, tick, left, cleanup, apply, latency = 0
    const { RandomTable } = load('src/app/dashboard/play/random-table.tsx', {
        './random-table-action': { async randomTableAction(...args) {
            const reply = await actions.randomTableAction(...args)
            now += latency
            return reply
        } }, 'next/link': { default: 'a' },
        '@/features/game/settlement': load('src/features/game/settlement.ts', {}),
        react: {
            useActionState: action => { apply = action; return [result, () => {}, pending] },
            useState: initial => [left ?? initial, value => { left = value }],
            useEffect: effect => { if (!cleanup) cleanup = effect() },
        },
    }, {
        performance: { now: () => now },
        window: { setInterval(callback) { tick = callback; return 1 }, clearInterval() {} },
        document: { addEventListener() {}, removeEventListener() {} },
    })
    const render = () => renderToStaticMarkup(RandomTable())
    assert.match(render(), /todas as páginas/)
    assert.doesNotMatch(render(), /value="accept"/)
    data = offered
    const request = new FormData()
    request.set('choice', 'request')
    latency = 35001
    assert.equal((await apply(result, request)).state, 'expired', 'cannot open an expired proposal after a stalled response')
    now = 0
    latency = 3000
    result = await apply(result, request)
    assert.equal(result.remainingMs, 32000)
    assert.equal(result.deadline, 35000)
    const html = render()
    for (const text of ['2/4', 'Teste', '32 s', '50 créditos', '20%', '80 créditos', 'sem taxa', 'sem assistência externa', 'value="accept"', 'value="decline"']) {
        assert.ok(html.includes(text), text)
    }
    pending = true
    assert.equal(render().match(/disabled=""/g)?.length, 2)
    pending = false
    now = 35001
    tick()
    assert.doesNotMatch(render(), /value="accept"/)
    assert.match(render(), /Pedir outra proposta/)
    cleanup()
    result = retry
    assert.match(render(), /Repetir confirmação/)
    assert.ok(render().includes(id))
    console.log('PASS random table UI: explicit decision, server deadline, retries, session and mode guards, RPC arguments and trusted redirect')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
