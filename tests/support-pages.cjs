// Real form handlers and PostgREST query builder, simulated transport and session.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const vm = require("node:vm")
const ts = require("typescript")
const { PostgrestClient } = require("@supabase/postgrest-js")

function load(path, imports = {}) {
  const box = { exports: {}, require(name) {
    if (Object.hasOwn(imports, name)) return imports[name]
    if (["react/jsx-runtime", "lucide-react"].includes(name)) return require(name)
    throw Error("Unexpected module: " + name)
  } }
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path, "utf8"), { compilerOptions }).outputText, box)
  return box.exports
}

const uid = n => "00000000-0000-4000-8000-" + n.toString().padStart(12, "0")

async function support() {
  const ticket = uid(8000), game = uid(8001), owner = uid(8002)
  const time = "2026-12-29T11:00:00.123456+00:00"
  const messages = Array.from({ length: 1003 }, (_, i) => ({
    id: uid(i), message: "line " + i, created_at: time, sender_id: owner,
  })).reverse()
  let user = owner, role = "user", aal = "aal1", banned = false, credentialFailure = false
  const calls = []
  const db = new PostgrestClient("http://127.0.0.1:9", { fetch: async (url, options) => {
    const { pathname, searchParams: q } = new URL(url)
    calls.push({ pathname, q, method: options.method })
    if (pathname === "/profiles") return Response.json({ role, is_banned: banned })
    if (pathname === "/public_profiles") return Response.json([{ id: owner, username: "Synthetic" }])
    if (pathname === "/live_conversations" && q.get("id")) {
      return Response.json(q.has("user_id") && q.get("user_id") !== "eq." + owner ? [] : [{ id: ticket }])
    }
    if (pathname === "/live_conversations") {
      const start = Number(q.get("offset"))
      return Response.json(Array.from({ length: Number(q.get("limit")) }, (_, i) => ({
        id: uid(start + i), status: "active", agent_id: null,
      })))
    }
    if (pathname === "/live_messages") {
      const cursor = q.get("or")?.match(/id\.lt\.([\da-f-]+)/)?.[1]
      return Response.json(messages.filter(m => !cursor || m.id < cursor).slice(0, Number(q.get("limit"))))
    }
    throw Error("Unexpected table")
  } })
  db.auth = {
    getUser: async () => ({ data: { user: user && { id: user } } }),
    getClaims: async () => ({ data: { claims: { aal } }, error: credentialFailure }),
  }
  const { deskPage, mySupportPage, supportHistory } = load("src/features/chat/support-pages.ts", {
    "@/lib/supabase/server": { createClient: async () => db },
    "@/lib/admin-mfa": load("src/lib/admin-mfa.ts", { "server-only": {} }),
    "./status": load("src/features/chat/status.ts"),
  })
  const invalid = "invalid,or(user_id.not.is.null)"
  await assert.rejects(deskPage(0, "all", invalid))
  await assert.rejects(deskPage(0, "unknown", game))
  await assert.rejects(mySupportPage(-1))
  await assert.rejects(supportHistory("desk", invalid, null))
  await assert.rejects(supportHistory("mine", ticket, { id: uid(1), created_at: time + invalid }))
  assert.equal(calls.length, 0)
  await assert.rejects(deskPage(0, "all", ""))
  await assert.rejects(supportHistory("desk", ticket, null))
  user = uid(99)
  await assert.rejects(supportHistory("mine", ticket, null))
  assert(!calls.some(c => c.pathname === "/live_messages"))
  user = owner
  const mine = await mySupportPage(4)
  assert.equal(mine.rows[0].id, uid(100))
  assert.equal(calls.at(-1).q.get("user_id"), "eq." + owner)
  const latest = await supportHistory("mine", ticket, null)
  assert.equal(latest.rows.length, 50)
  assert.equal(latest.rows.at(-1).message, "line 1002")
  assert.equal(latest.rows[0].sender, "Synthetic")
  assert.equal(latest.rows[0].sender_id, null)
  messages.unshift({ ...messages[0], id: uid(1003), message: "new reply" })
  let older = latest.older
  const ids = latest.rows.map(m => m.id)
  while (older) {
    const previous = await supportHistory("mine", ticket, older)
    assert(previous.rows.length && previous.rows.at(-1).id < older.id)
    ids.unshift(...previous.rows.map(m => m.id))
    older = previous.older
  }
  assert.equal(ids.length, 1003)
  assert(ids.every((id, i) => id === uid(i)))
  const historyCalls = calls.filter(c => c.pathname === "/live_messages")
  assert(historyCalls.every(c => c.q.get("order") === "created_at.desc.nullslast,id.desc" &&
    c.q.get("conversation_id") === "eq." + ticket && c.q.get("limit") === "51"))
  assert.equal(historyCalls[1].q.get("or"), `(created_at.lt.${time},and(created_at.eq.${time},id.lt.${uid(953)}),created_at.is.null)`)
  role = "admin"
  await assert.rejects(deskPage(0, "all", ""))
  aal = "aal2"
  credentialFailure = true
  await assert.rejects(supportHistory("desk", ticket, null))
  credentialFailure = false
  const page = await deskPage(8, "waiting_agent", game)
  assert(page.more && page.rows.length === 25 && page.rows[0].id === uid(200))
  const desk = calls.at(-1).q
  assert.equal(desk.get("or"), `(id.eq.${game},game_id.eq.${game})`)
  assert.equal(desk.get("status"), "in.(waiting_agent,open)")
  assert(!desk.get("select").includes("email"))
  assert.equal((await supportHistory("desk", ticket, null)).rows.at(-1).message, "new reply")
  banned = true
  await assert.rejects(deskPage(0, "all", ""))
  await assert.rejects(mySupportPage(0))
  banned = false
  user = null
  await assert.rejects(mySupportPage(0))
  assert(calls.every(c => c.method === "GET"))
}

async function lobby() {
  const { lobbyProblem } = load("src/app/dashboard/play/lobby-problem.ts")
  assert.match(lobbyProblem("join", "Participação indisponível. Motivo privado"), /elegibilidade/)
  assert.doesNotMatch(lobbyProblem("cancel", "database private details"), /private/)
  const slots = []
  let index = 0
  const react = {
    useMemo: fn => fn(), useEffect() {}, useRef: current => react.useState({ current })[0], useCallback: fn => fn,
    useState(value) {
      const i = index++
      if (!(i in slots)) slots[i] = value
      return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next }]
    },
  }
  const redirect = Error("redirect")
  const invites = []
  const { LobbyGrid } = load("src/features/game/components/lobby-grid.tsx", {
    react, "../settlement": { settlementAmounts: () => ({ perWinner: 80 }) }, "../lobby": {},
    "@/lib/supabase/client": { createClient: () => ({}) }, "next/image": {}, "next/link": {},
    "next/navigation": { unstable_rethrow: e => { if (e === redirect) throw e } },
    "@/components/submit-button": {}, "@/features/game/actions": {
      getFriendsForInvite: async () => [{ id: "friend", username: "A" }],
      sendTableInvite: async (...args) => { invites.push(args); return { success: true } },
    },
  })
  let failure
  const action = operation => async () => {
    if (failure instanceof Error) throw failure
    return lobbyProblem(operation, failure)
  }
  function render(canJoin = true) {
    index = 0
    const tree = LobbyGrid({
      canJoin,
      currentUserId: "owner", onJoinGame: action("join"), onCancelGame: action("cancel"),
      initialLobby: { games: ["owner", "other"].map(id => ({
        id, host_id: id, stake: 50, game_players: [], profiles: { username: id },
      })) },
    })
    const forms = [], chairs = []
    let send
    let alert
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node?.props) return
      if (node.type === "form") forms.push(node.props.action)
      if (node.props.title === "Convidar amigo") chairs.push(node.props.onClick)
      if (node.type === "button" && node.props.onClick && node.props.disabled === false) send = node.props.onClick
      if (node.props.role === "alert") alert = node.props.children[0].props.children[0].props.children
      walk(node.props.children)
    }
    walk(tree)
    return { forms, alert, chairs, send }
  }
  failure = "Saldo insuficiente"
  assert.equal(render(false).forms.length, 2, "retain host access and cancellation but hide new joins")
  assert.equal(render().forms.length, 3)
  assert.match(lobbyProblem("join", "IDENTITY_REQUIRED: detalhe privado"), /segundo fator/)
  assert.doesNotMatch(lobbyProblem("join", "IDENTITY_REQUIRED: detalhe privado"), /privado/)
  assert.match(lobbyProblem("join", "Limite de entradas atingido"), /Segurança e limites/)
  await render().forms[2](new FormData())
  assert.match(render().alert, /Saldo insuficiente/)
  failure = "Não é possível cancelar um jogo em andamento"
  await render().forms[1](new FormData())
  assert.match(render().alert, /Só pode cancelar/)
  failure = Error("offline")
  await render().forms[0](new FormData())
  assert.match(render().alert, /histórico/)
  failure = redirect
  await assert.rejects(render().forms[2](new FormData()), e => e === redirect)
  assert.equal(render().alert, undefined)
  for (const seat of [0,1,2,3]) {
    await render().chairs[seat]()
    await render().send()
    assert.deepEqual(invites[seat], ["owner", "friend", seat < 2 ? "A" : "B"])
  }
}

Promise.resolve().then(support).then(lobby).then(() => {
  console.log("PASS support access, MFA, paged requests, 1003 messages across a new reply, lobby refusals and redirect (offline)")
}).catch(error => { console.error(error); process.exitCode = 1 })
