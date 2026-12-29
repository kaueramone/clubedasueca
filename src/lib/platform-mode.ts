import 'server-only'
import { operationalPolicy } from './operational-policy'

/** This build supports test credits only. Real operation requires a separate release. */
export function assertBetaMode() {
    if (!operationalPolicy(process.env.PLATFORM_MODE).demoCreditsEnabled) {
        throw new Error('Operações indisponíveis: esta versão suporta apenas créditos de teste.')
    }
}
