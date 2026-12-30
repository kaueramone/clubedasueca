import 'server-only'
import { dashboardAccount, dashboardParticipation, dashboardSession } from '../dashboard-data'

type CreditAccess =
    | { available: true; maximum: number }
    | { available: false; error: string; participation?: boolean }

export const identityNotice = 'A adição de créditos requer uma verificação de identidade que ainda não está confirmada. Esta versão não recebe documentos. Não envie o BI nem fotografias por chat ou email.'
const unavailable = 'Não foi possível confirmar a disponibilidade de créditos. Volte a consultar a carteira mais tarde.'

/** Only return safe presentation data. The optional RPC may describe a private document. */
export async function creditAccess(): Promise<CreditAccess> {
    const { supabase } = await dashboardSession()
    try {
        const [{ profile, balance }, { status, pauseEnd }] = await Promise.all([dashboardAccount(), dashboardParticipation()])
        if (!profile?.birth_date || profile.is_banned || balance === null || status === 'unavailable')
            return { available: false, error: unavailable }
        if (status === 'paused')
            return { available: false, error: `Participação em pausa até ${pauseEnd} (hora de Moçambique).`, participation: true }
        if (status === 'confirm')
            return { available: false, error: 'Confirme a sua elegibilidade antes de consultar a disponibilidade de créditos.', participation: true }
        if (status !== 'ready')
            return { available: false, error: 'A adição de créditos está temporariamente suspensa.' }

        const maximum = Math.min(10000, Math.floor(100000 - balance))
        if (maximum < 50)
            return { available: false, error: 'Não há espaço para adicionar o mínimo de 50 créditos sem ultrapassar o limite de 100 000.' }

        const result = await supabase.rpc('identity_credit_status')
        // The base schema has no document module. Only the specific missing
        // function response is compatible. process_deposit rechecks eligibility
        // and any document requirement atomically even if a schema cache is stale.
        const baseSchema = result.status === 404 && result.error?.code === 'PGRST202'
        if (!baseSchema) {
            if (result.error !== null || result.status !== 200)
                return { available: false, error: unavailable }
            if (result.data !== null)
                return { available: false, error: typeof result.data === 'string' && result.data.trim() ? identityNotice : unavailable }
        }
        return { available: true, maximum }
    } catch {
        return { available: false, error: unavailable }
    }
}
