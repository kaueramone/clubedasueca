// All network modules are replaced before evaluating the real actions and check.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const crypto = require('node:crypto')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}, globals = {}) {
    const box = { exports: {}, URL, ...globals, require(name) {
        if (Object.hasOwn(imports, name)) return imports[name]
        throw Error('Unexpected dependency ' + name)
    } }
    const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    vm.runInNewContext(outputText, box)
    return box.exports
}

const password = '  Fixture-Ç-Offline!  '
const digest = crypto.createHash('sha1').update(password).digest('hex').toUpperCase()
const suffix = digest.slice(5)
const lines = Array.from({ length: 799 }, (_, i) => i.toString(16).padStart(35, '0') + ':' + (i % 5))
const padded = count => [...lines, suffix + ':' + count].join('\r\n') + '\r\n'
const allowed = padded(0)
const rejected = padded(2)
const requests = []
let reply, timeout, logCount = 0
const log = () => logCount++
const checker = load('src/features/auth/pwned-passwords.ts', {
    'server-only': {}, 'node:crypto': crypto,
    'node:https': { get(url, options, deliver) {
        requests.push({ url, options })
        const request = new EventEmitter()
        queueMicrotask(() => {
            if (reply.network) return request.emit('error', Error('private details'))
            if (reply.timeout) {
                options.signal.addEventListener('abort', () => request.emit('error', Error('timed out')))
                return timeout.abort()
            }
            const response = Object.assign(new EventEmitter(), {
                statusCode: reply.status ?? 200,
                headers: { 'content-type': reply.type ?? 'text/plain; charset=utf-8' },
                complete: reply.complete ?? true,
                setEncoding() {},
                destroy() { this.destroyed = true },
            })
            deliver(response)
            if (response.destroyed) return
            if (reply.error) return response.emit('error', Error('private details'))
            const text = reply.body ?? allowed
            response.emit('data', text.slice(0, 25))
            response.emit('data', text.slice(25))
            if (!response.destroyed) response.emit('end')
            response.emit('close')
        })
        return request
    } },
}, {
    console: { log, warn: log, error: log, info: log, debug: log },
    AbortSignal: { timeout(ms) {
        assert.ok(ms > 0 && ms <= 5000)
        timeout = new AbortController()
        return timeout.signal
    } },
})

async function main() {
    const check = () => checker.checkNewPassword(password)
    reply = {}
    assert.equal(await check(), null)
    reply = { body: rejected.toLowerCase().replaceAll('\r\n', '\n') }
    assert.match(await check(), /fuga de dados/)
    for (reply of [
        { network: true }, { timeout: true }, { error: true }, { complete: false },
        { status: 301 }, { status: 404 }, { status: 429 }, { status: 503 }, { type: 'text/html' },
        { body: '' }, { body: lines.join('\n') }, { body: allowed.replace(/:\d/g, ':0') },
        { body: allowed + 'bad' }, { body: padded(-1) }, { body: 'x'.repeat(100000) },
    ]) assert.match(await check(), /Não foi possível verificar/)

    let active = true, banned = false, verified = true
    const writes = []
    const client = {
        auth: {
            getUser: async () => ({ data: { user: active ? { id: 'fixture' } : null } }),
            signUp: async data => { writes.push(data.password); return { data: { session: {} } } },
            updateUser: async data => { writes.push(data.password); return {} },
        },
        from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { is_banned: banned } }) }) }) }),
    }
    const consent = load('src/lib/registration-consent.ts')
    const actions = load('src/app/auth/actions.ts', {
        '@/features/auth/pwned-passwords': checker,
        '@/features/auth/recovery': load('src/features/auth/recovery.ts'),
        '@/lib/registration-consent': consent,
        '@/lib/supabase/server': { createClient: async () => client },
        'next/cache': { revalidatePath() {} },
        'next/headers': { headers: async () => new Headers() },
        'next/navigation': { redirect(url) { throw Error(url) } },
    }, {
        AbortSignal, process: { env: { TURNSTILE_SECRET_KEY: 'test-only' } },
        fetch: async url => {
            assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
            return { ok: true, json: async () => ({ success: verified }) }
        },
    })
    const form = new FormData()
    for (const [k,v] of Object.entries({
        acceptedTerms: consent.REGISTRATION_TERMS_VERSION, 'cf-turnstile-response': 'fixture',
        fullName: 'Fixture', birthDate: '1990-01-01', email: 'fixture@example.invalid',
        password, confirmPassword: password,
    })) form.set(k, v)
    const signup = () => actions.signup(null, form)
    const reset = () => actions.updatePassword(form)
    const before = requests.length
    verified = false
    assert.ok((await signup()).error)
    verified = true
    active = false
    assert.ok((await reset()).error)
    active = true
    banned = true
    assert.ok((await reset()).error)
    banned = false
    for (const attempt of [signup, reset]) {
        for (const value of ['short', 'x'.repeat(129)]) {
            form.set('password', value)
            form.set('confirmPassword', value)
            assert.match((await attempt()).error, /128/)
        }
        form.set('password', password)
        assert.match((await attempt()).error, /coincidem/)
        form.set('confirmPassword', password)
    }
    assert.equal(requests.length, before)
    for (const attempt of [signup, reset]) {
        reply = { body: rejected }
        assert.match((await attempt()).error, /fuga de dados/)
        reply = { status: 503 }
        assert.match((await attempt()).error, /Não foi possível verificar/)
    }
    assert.equal(writes.length, 0)
    reply = {}
    for (const attempt of [signup, reset]) await assert.rejects(attempt, /\/dashboard/)
    assert.deepEqual(writes, [password, password])
    assert.equal(requests.length, before + 6)
    for (const { url, options } of requests) {
        assert.ok(url === 'https://api.pwnedpasswords.com/range/' + digest.slice(0, 5))
        assert.deepEqual(Object.keys(options).sort(), ['headers', 'signal'])
        assert.deepEqual({ ...options.headers }, { 'Add-Padding': 'true', 'Cache-Control': 'no-store' })
    }
    assert.equal(logCount, 0)
    assert.match(JSON.stringify(load('src/lib/legal-content.ts').legalDocuments.privacidade), /Pwned Passwords/)
    console.log('PASS password range checks, padding, malformed responses, timeout, signup and reset (offline mocks)')
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
