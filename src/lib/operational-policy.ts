export type OperationalState = 'DEMO' | 'PRE_LICENSE' | 'LICENSED_TEST' | 'PAUSED'

/** Pure policy; pass server configuration, never browser input. No real-money state exists. */
export function operationalPolicy(value?: string) {
    const state: OperationalState = value === 'beta' || value === 'DEMO' || !value ? 'DEMO'
        : value === 'PRE_LICENSE' || value === 'LICENSED_TEST' ? value : 'PAUSED'
    return { state, demoCreditsEnabled: state !== 'PAUSED', realMoneyEnabled: false as const }
}
