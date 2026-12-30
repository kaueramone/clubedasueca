export const reasons = {
    outage: 'Falha de serviço',
    integrity: 'Integridade em análise',
    clock: 'Falha do relógio',
    recovered: 'Condições de jogo repostas',
    irrecoverable: 'Recuperação impossível',
    invalid_state: 'Estado da partida inválido',
} as const

export type Reason = keyof typeof reasons
export type Operation = 'pause' | 'resume' | 'propose_void' | 'void'

export type Table = {
    game_id: string
    revision: number
    stake: number
    turn_started_at: string | null
    suspended_at: string | null
    seconds_left: number | null
    operation: 'pause' | 'propose_void' | null
    reason: Reason | null
    own_review: boolean | null
}

export type Decision = {
    game: string
    expected: number
    turn: string | null
    operation: Operation
    reason: Reason
    request: string
}

export function validId(id: unknown): id is string {
    return typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
}

export function canSubmit(input: Decision) {
    if (!input || !validId(input.game) || !validId(input.request) ||
        !Number.isSafeInteger(input.expected) || input.expected < 0 || input.expected > 2147483645) return false
    if (input.operation === 'pause') {
        // Keep the original microseconds for PostgreSQL's exact turn comparison.
        return input.expected % 2 === 0 && typeof input.turn === 'string' &&
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(input.turn) &&
            Number.isFinite(Date.parse(input.turn)) && ['outage', 'integrity', 'clock'].includes(input.reason)
    }
    if (input.turn !== null || input.expected % 2 !== 1) return false
    if (input.operation === 'resume') return input.reason === 'recovered'
    return (input.operation === 'propose_void' || input.operation === 'void') &&
        (input.reason === 'irrecoverable' || input.reason === 'invalid_state')
}
