// Exercise the real Next components and action with a restricted in-memory
// transport. The companion gli-interruptions.cjs verifies the PostgreSQL RPCs.
'use strict'
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const vm = require('node:vm')
const ts = require('typescript')
const { renderToStaticMarkup } = require('react-dom/server')
const runtime = require('react/jsx-runtime')
const ui = {
  'react/jsx-runtime': runtime,
  react: require('react'),
  'lucide-react': require('lucide-react'),
  'next/link': { default: ({ href, children }) => runtime.jsx('a', { href, children }) },
  'next/navigation': { useRouter: () => ({}) },
}
function compile(name, dependencies = {}) {
  const script = readFileSync(join(__dirname, '../src', name), 'utf8')
  const source = ts.transpileModule(script, { fileName: name, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText
  const box = { exports: {}, require(name) {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    if (Object.hasOwn(ui, name)) return ui[name]
    throw Error('Unexpected import: ' + name)
  } }
  vm.runInNewContext(source, box)
  return box.exports
}
const base = 'app/admin/interruptions/'
const contract = compile(base + 'contract.ts')
const game = randomUUID()
const turn = '2026-12-30T12:05:04.456789+00:00'
const auth = { user: { id: randomUUID() }, aal: 'aal2', role: 'admin', is_banned: false }
let calls = []
let response = { data: 1 }
const fake = {
  auth: {
    getUser: async () => ({ data: { user: auth.user } }),
    getClaims: async () => ({ data: { claims: { aal: auth.aal } } }),
  },
  from(name) {
    const query = {
      select: () => query, eq: () => query, order: () => query,
      single: async () => ({ data: name === 'profiles' ? { role: auth.role, is_banned: auth.is_banned } : null }),
      maybeSingle: async () => ({ data: null }),
      range: async () => ({ data: [] }),
    }
    return query
  },
  rpc: async (name, args) => { calls.push({ name, ...args }); return response },
}
const server = { createClient: async () => fake }
const actions = compile(base + 'actions.ts', {
  './contract': contract,
  '@/lib/admin-mfa': compile('lib/admin-mfa.ts', { 'server-only': {} }),
  '@/lib/supabase/server': server,
})
const panel = compile(base + 'interruption-panel.tsx', { './actions': actions, './contract': contract })
const page = compile(base + 'page.tsx', {
  '@/lib/supabase/server': server, './contract': contract, './interruption-panel': panel,
}).default
const history = compile('app/dashboard/history/page.tsx', { '@/lib/supabase/server': server }).default

async function main() {
  const pause = { game, turn, request: randomUUID(), expected: 0, operation: 'pause', reason: 'clock' }
  const submit = patch => actions.reviewGame({ ...pause, ...patch })
  for (const patch of [
    { game: 'no' }, { request: null }, { turn: 'malformed' }, { expected: -1 }, { expected: 1 },
    { operation: 'void' }, { reason: 'other' }, { reason: 'recovered' }, { turn: null },
  ]) assert.equal(await submit(patch), 'invalid')
  for (const [key, value] of [['user', null], ['aal', 'aal1'], ['is_banned', true], ['role', 'user']]) {
    const previous = auth[key]
    auth[key] = value
    assert.equal(await submit({}), 'denied')
    auth[key] = previous
  }
  assert.equal(calls.length, 0)
  assert.equal(await submit({ stake: 900, actor: randomUUID() }), 'accepted')
  assert.deepEqual(calls.pop(), { name: 'review_game_interruption', p_game: game, p_expected: 0, p_expected_turn: turn,
    p_request: pause.request, p_reason: 'clock', p_operation: 'pause' })
  for (const [operation, reason, expected, data] of [
    ['resume', 'recovered', 1, 2], ['propose_void', 'invalid_state', 1, 3], ['void', 'invalid_state', 3, 4],
  ]) {
    response = { data }
    assert.equal(await submit({ operation, reason, expected, turn: null, request: randomUUID() }), 'accepted')
  }
  for (const [code, state] of [['42501','denied'], ['P0001','changed'], ['57014','unknown']]) {
    response = { error: { code, message: 'PRIVATE' } }
    assert.equal(await submit({}), state)
  }
  response = { data: 99 }
  assert.equal(await submit({}), 'unknown')
  calls = []
  const render = async (rows, params = {}) => {
    response = { data: rows }
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(params) }))
    assert.doesNotMatch(html, /PRIVATE/)
    return html
  }
  assert.match(await render([], { game: 'invalid' }), /identificador completo/)
  assert.equal(calls.length, 0)
  const open = { game_id: game, turn_started_at: turn, stake: 10.01, revision: 0, suspended_at: null }
  assert.match(await render([open], { game }), /Suspender/)
  assert.deepEqual(calls.pop(), { name: 'admin_game_interruptions', p_game: game, p_offset: 0 })
  const held = { ...open, turn_started_at: null, suspended_at: turn, seconds_left: 8, revision: 1, operation: 'pause', reason: 'clock' }
  assert.match(await render([{ ...held, own_review: true }]), /Propor anulação/)
  const colleague = await render([{ ...held, own_review: false }])
  assert.doesNotMatch(colleague, /Propor anulação|Anular e devolver entradas/)
  assert.match(colleague, /Retomar partida/)
  const proposed = { ...held, operation: 'propose_void', reason: 'invalid_state', revision: 3 }
  assert.doesNotMatch(await render([{ ...proposed, own_review: true }]), /Anular e devolver entradas/)
  const review = await render([{ ...proposed, own_review: false }])
  assert.match(review, /Anular e devolver entradas/)
  assert.match(review, /type="checkbox" required/)
  assert.match(review, /10.01 créditos/)
  const many = Array.from({ length: 21 }, () => ({ ...open, game_id: randomUUID() }))
  const paged = await render(many, { page: '2' })
  assert.equal(calls.at(-1).p_offset, 20)
  assert.match(paged, /Seguinte/)
  assert(!paged.includes(many[20].game_id))
  response = { data: [{ game_id: game, revision: 4, operation: 'void', returned: 10.01, recorded_at: turn }] }
  const log = renderToStaticMarkup(await history({ searchParams: Promise.resolve({ events: '2' }) }))
  assert.deepEqual(calls.pop(), { name: 'my_game_interruptions', p_offset: 20 })
  assert.match(log, /Partida anulada/)
  assert.match(log, /Recebeu de volta 10.01 créditos de teste/)
  assert(log.includes(game))
  console.log('PASS interruption UI: action, session, microseconds, review separation, pagination and player refund history')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
