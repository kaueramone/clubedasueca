export const metrics = {
    finished: 'Mesas terminadas',
    included: 'Mesas analisadas',
    excluded: 'Lugares ou pontuações inválidos',
    ties: 'Empates',
    pairs: 'Duplas recorrentes',
    rematches: 'Confrontos recorrentes',
    rapid: 'Confrontos concentrados numa hora',
    dominant: 'Confrontos com domínio de uma dupla',
    combined: 'Confrontos com ambos os sinais',
    switches: 'Grupos que mudaram de parceiros',
    automatic: 'Mesas com jogada automática registada',
    incompleteMoves: 'Mesas sem 40 jogadas com origem indicada',
    incompleteReceipts: 'Mesas sem quatro recibos correspondentes',
} as const

export type Operation = 'preview' | 'review' | 'escalate' | 'export'
export type Report = Record<keyof typeof metrics, number> & {
    schema: 'sueca-integrity-1'
    zone: 'Africa/Maputo'
    start: string
    end: string
    days: number
}

export function validDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) return false
    const date = new Date(value)
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function parseReport(data: unknown, end: string, days: number): Report | null {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const raw = data as Record<string, unknown>
    if (raw.schema !== 'sueca-integrity-1' || raw.zone !== 'Africa/Maputo' ||
        raw.end !== end || !validDay(end) || raw.days !== days || ![1, 7, 30].includes(days) ||
        !validDay(raw.start) || Date.parse(end) - Date.parse(raw.start) !== (days - 1) * 86400000) return null

    const keys = Object.keys(metrics) as (keyof typeof metrics)[]
    if (Object.keys(raw).length !== keys.length + 5) return null
    const counts = {} as Record<keyof typeof metrics, number>
    for (const key of keys) {
        const n = raw[key]
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null
        counts[key] = n
    }
    const { included, excluded, finished, rematches, combined, rapid, dominant, pairs, switches } = counts
    if (included + excluded !== finished || rematches * 5 > included || pairs * 5 > included * 2 ||
        switches * 5 > included || combined > Math.min(rapid, dominant) ||
        rapid + dominant - combined > rematches ||
        [counts.automatic, counts.ties, counts.incompleteMoves, counts.incompleteReceipts].some(v => v > included)) return null
    return { schema: raw.schema, zone: raw.zone, start: raw.start, end, days, ...counts }
}

