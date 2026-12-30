// Only unresolved sends survive a reload in this tab. The RPC deduplicates
// by (game, author, request ID), so the same words after success are a new send.
const storageKey = 'sueca_chat_pending_v1'
const lifetime = 10 * 60 * 1000
const limit = 8
type Pending = { id: string; fingerprint: string; expiresAt: number; confirmed?: boolean; memoryText?: string }

function read(): Pending[] {
    try {
        const raw = sessionStorage.getItem(storageKey)
        if (!raw) return []
        const now = Date.now()
        const rows = JSON.parse(raw)
        const valid = Array.isArray(rows) ? rows.filter(row =>
            typeof row?.id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(row.id) &&
            typeof row.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(row.fingerprint) &&
            Number.isSafeInteger(row.expiresAt) && row.expiresAt > now && row.expiresAt <= now + lifetime
        ).slice(-limit).map(({ id, fingerprint, expiresAt }) => ({ id, fingerprint, expiresAt })) : []
        if (valid.length !== rows?.length) write(valid)
        return valid
    } catch { return [] }
}

function write(records: Pending[]) {
    try {
        if (!records.length) sessionStorage.removeItem(storageKey)
        else sessionStorage.setItem(storageKey, JSON.stringify(records.map(({ id, fingerprint, expiresAt }) =>
            ({ id, fingerprint, expiresAt }))))
    } catch { /* Quota or disabled storage. Keep pending sends in this component. */ }
}

async function digest(user: string, game: string, text: string) {
    try {
        const bytes = new TextEncoder().encode(JSON.stringify([user, game, text]))
        const hash = await crypto.subtle.digest('SHA-256', bytes)
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
    } catch { return '' }
}

export function pendingChat(user?: string, game?: string) {
    // TableSession is keyed by user and game. Load lazily, never during SSR.
    let records: Pending[] | undefined
    function active() {
        const now = Date.now()
        if (records?.some(item => item.expiresAt <= now)) read() // prune expired browser entries too
        records = (records ?? read()).filter(item => item.expiresAt > now && !item.confirmed)
        return records
    }

    async function prepare(text: string): Promise<Pending> {
        if (!user || !game) throw new Error('Confirma a tua sessão antes de enviar uma mensagem.')
        // A history refresh can confirm the pending attempt during digest().
        // Keep the original object so the caller can skip a now-obsolete retry.
        const candidates = active()
        const fingerprint = await digest(user, game, text)
        const existing = candidates.find(item => item.expiresAt > Date.now() &&
            (item.fingerprint ? item.fingerprint === fingerprint : item.memoryText === text))
        if (existing) return existing
        const item: Pending = { id: crypto.randomUUID(), fingerprint, expiresAt: Date.now() + lifetime }
        if (!fingerprint) item.memoryText = text
        else write([...read(), item].slice(-limit))
        records = [...active(), item].slice(-limit)
        return item
    }

    function confirm(id: string) {
        const item = active().find(entry => entry.id === id)
        if (!item) return false
        item.confirmed = true
        write(read().filter(entry => entry.id !== id))
        return true
    }

    async function history(rows: { author_id: string; request_id: string; text: string }[], current = () => true) {
        const delivered = new Set<string>()
        const candidates = active()
        if (!user || !game || !candidates.length) return delivered
        const matching = []
        for (const row of rows) {
            if (row.author_id !== user) continue
            const item = candidates.find(entry => entry.id === row.request_id)
            if (!item) continue
            const matches = item.fingerprint ? item.fingerprint === await digest(user, game, row.text)
                : item.memoryText === row.text
            if (matches) matching.push(row)
        }
        if (current()) for (const row of matching) {
            if (confirm(row.request_id)) delivered.add(row.text)
        }
        return delivered
    }

    return { prepare, confirm, history }
}
