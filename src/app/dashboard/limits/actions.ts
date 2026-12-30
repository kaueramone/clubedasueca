'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'

type Outcome = { success?: string; error?: string }

export async function changePlayerLimit(_previous: Outcome, form: FormData): Promise<Outcome> {
    const client = await createClient()
    const { data: { user }, error: authError } = await client.auth.getUser()
    if (authError || !user) return { error: 'Inicie sessão para alterar os limites.' }

    const kind = form.get('kind')
    const value = form.get('value')
    const revision = form.get('revision')
    if ((kind !== 'stake' && kind !== 'loss' && kind !== 'minutes') ||
        typeof revision !== 'string' || !/^\d{1,10}$/.test(revision) || Number(revision) > 2147483647 ||
        typeof value !== 'string' || !/^\d{1,6}(?:[.,]\d{1,2})?$/.test(value)) {
        return { error: 'Indique um limite válido.' }
    }
    const amount = Number(value.replace(',', '.'))
    if (kind === 'minutes' && (!Number.isInteger(amount) || amount > 1440)) {
        return { error: 'Escolha um número inteiro de 0 a 1 440 minutos.' }
    }
    if (amount > 100000) return { error: 'O máximo é de 100 000 créditos.' }

    const { data, error } = await client.rpc('set_player_limit', {
        p_kind: kind, p_value: amount, p_revision: Number(revision),
    })
    if (error?.code === 'P7113') return { error: 'Confirme o código do autenticador antes de pedir um aumento.' }
    if (error?.code === 'P7114') {
        revalidatePath('/dashboard/limits')
        return { error: 'Este limite mudou. Reveja o valor actual antes de voltar a guardar.' }
    }
    if (error?.code === '42501') return { error: 'Esta alteração está indisponível. Verifique a pausa e a sessão.' }
    if (error || !data) return { error: 'Não foi possível confirmar a alteração. Volte a consultar os limites.' }
    revalidatePath('/dashboard/limits')
    return { success: data.effective_at ? 'Aumento agendado. Até lá mantém-se o limite actual.' : 'Limite actualizado.' }
}
