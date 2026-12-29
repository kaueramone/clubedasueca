// Standalone, offline check. Uses a new in-memory PostgreSQL engine and synthetic seats.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { renderToStaticMarkup } = require('react-dom/server')
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const { installGameSchema, installCurrentMigrations } = require('./database-schema.cjs')

function load(file, imports) {
    const box = { exports: {}, require(name) {
        if (name in imports) return imports[name]
        if (['react/jsx-runtime', 'lucide-react'].includes(name)) return require(name)
        throw Error('Unexpected dependency: ' + name)
    } }
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions }).outputText, box)
    return box.exports
}

async function checkAdminAccess(report) {
    const mfa = load('src/lib/admin-mfa.ts', { 'server-only': {} })
    let user = null, role = 'user', banned = false, aal = 'aal1', calls = 0
    const client = {
        auth: {
            getUser: async () => ({ data: { user } }),
            getClaims: async () => ({ data: { claims: { aal } }, error: null }),
        },
        from() {
            return { select() { return this }, eq() { return this },
                single: async () => ({ data: { role, is_banned: banned } }) }
        },
    }
    const actions = load('src/app/admin/actions.ts', {
        'next/cache': {}, '@/lib/admin-mfa': mfa, '@/lib/supabase/server': { createClient: async () => client },
        '@/lib/supabase/service': { createServiceClient() {
            calls++
            return { rpc: async name => {
                assert.equal(name, 'admin_fair_play_signals')
                return { data: report, error: null }
            } }
        } },
    })
    const query = actions.getFairPlaySignals
    await assert.rejects(query())
    user = { id: 'fixture' }
    aal = 'aal2'
    await assert.rejects(query())
    role = 'admin'; banned = true
    await assert.rejects(query())
    banned = false; aal = 'aal1'
    await assert.rejects(query())
    assert.equal(calls, 0, 'denied users cannot instantiate the privileged client')
    aal = 'aal2'
    const page = load('src/app/admin/integrity/page.tsx', {
        '../actions': actions, '@/components/admin/overview-controls': { RefreshOverview: () => null },
    }).default
    report.unexpected = 'must-not-escape'
    report.signals[0].samples[0].unexpected = 'must-not-escape'
    assert.doesNotMatch(JSON.stringify(await query()), /must-not-escape/)
    const html = renderToStaticMarkup(await page())
    assert.match(html, /Não prova conluio/)
    assert.match(html, /Como rever um sinal/)
    assert.ok(html.includes(report.signals[0].samples[0].game_id))
    aal = 'aal1'
    const blocked = renderToStaticMarkup(await page())
    assert.match(blocked, /Consulta indisponível/)
    assert.ok(!blocked.includes(report.signals[0].samples[0].game_id))
}

async function main() {
    const db = new PGlite()
    const exec = sql => db.exec(sql)
    const uid = n => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const game = n => '20000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const rpc = 'SELECT public.admin_fair_play_signals() AS report'
    const read = async () => {
        await exec('BEGIN READ ONLY; SET LOCAL ROLE service_role')
        try { return (await db.query(rpc)).rows[0].report }
        finally { await exec('ROLLBACK') }
    }
    function table(n, seats, { status = 'finished', age = n, badTeam = false } = {}) {
        return `INSERT INTO public.games(id,status,host_id,stake,created_at)
            VALUES ('${game(n)}','${status}','${uid(seats[0])}',50,now()-interval '${age} minutes');
            INSERT INTO public.game_players(game_id,user_id,position,team) VALUES
            ${seats.map((player, pos) =>
                `('${game(n)}','${uid(player)}',${pos},'${pos % 2 || badTeam ? 'B' : 'A'}')`).join(',')};`
    }
    try {
        await installGameSchema(exec, { pglite: true })
        await installCurrentMigrations(exec)
        await exec(`INSERT INTO auth.users(id,raw_user_meta_data)
            VALUES ${Array.from({ length: 46 }, (_, i) =>
                `('${uid(i + 1)}','{"birth_date":"1980-01-01","full_name":"Fixture ${i + 1}"}')`).join(',')};
            UPDATE public.profiles SET role='admin' WHERE id='${uid(1)}';`)
        for (const role of ['anon', 'authenticated']) {
            await exec(`SET ROLE ${role}; SELECT set_config('request.jwt.claim.sub','${uid(1)}',false);
                SELECT set_config('request.jwt.claims','{"aal":"aal2"}',false);`)
            await assert.rejects(db.query(rpc), error => error.code === '42501')
            await exec("RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false)")
        }
        assert.deepEqual((await read()).signals, [])
        const first = [1, 3, 2, 4]
        await exec([1, 2, 3, 4].map(n => table(n, first)).join('\n') +
            table(91, first, { status: 'waiting' }) + table(92, first, { status: 'playing' }) +
            table(93, first, { status: 'cancelled' }) + table(94, first, { age: 11520 }) +
            table(95, first, { age: -60 }) + table(96, [1, 3, 2]) + table(97, first, { badTeam: true }))
        const below = await read()
        assert.equal(below.reviewed, 4)
        assert.equal(below.excluded, 2)
        assert.equal(below.signals.length, 0)
        await exec(table(5, [4, 2, 3, 1]))
        const threshold = await read()
        assert.equal(Date.parse(threshold.as_of) - Date.parse(threshold.from_at), 168 * 3600000)
        assert.equal(threshold.partners, 2)
        assert.equal(threshold.opponents, 4)
        assert.equal(threshold.rematch, 1, 'swapping ends and seats does not create another match-up')
        assert.equal(threshold.signals.length, 7)
        for (const row of threshold.signals) {
            assert.equal(row.games, 5)
            assert.deepEqual(row.samples.map(sample => sample.game_id), [1, 2, 3, 4, 5].map(game))
        }
        assert.doesNotMatch(JSON.stringify(threshold), /10000000-0000|Fixture|user_id|username|avatar|email|content|hand|message/i)
        await exec(table(6, [1, 2, 3, 4]) + table(7, [1, 5, 2, 6]))
        const changed = await read()
        const totals = kind => changed.signals.filter(row => row.kind === kind).map(row => row.games)
        assert.deepEqual(totals('partners'), [6, 5])
        assert.deepEqual(totals('opponents'), [6, 6, 5, 5])
        assert.deepEqual(totals('rematch'), [5], 'the same quartet with changed partners is a different encounter')
        await checkAdminAccess(changed)
        let more = ''
        for (let i = 0; i < 10; i++) {
            const seats = [7, 8, 9, 10].map(n => n + i * 4)
            for (let j = 0; j < 5; j++) more += table(100 + i * 5 + j, seats)
        }
        await exec(more)
        const limited = await read()
        assert.equal(limited.partners, 22)
        assert.equal(limited.opponents, 44)
        assert.equal(limited.rematch, 11)
        assert.equal(limited.signals.length, 51, '20 groups per category, with full totals')
        assert.ok(limited.signals.every(row => row.samples.length === 5))
        console.log('PASS fair play: read-only aggregate, service-only grants, MFA, thresholds, team changes, seat references, privacy and output limits')
    } finally { await db.close() }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
