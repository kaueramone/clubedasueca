import Link from 'next/link'
import { dashboardSession } from '../dashboard-data'
import { PlayerMfa } from '@/components/player-mfa'
import { PlayerLimit, type Limit } from '@/components/player-limit'

const controls = [
    { kind: 'stake', title: 'Entradas', description: 'Soma das entradas, incluindo as que foram devolvidas.' },
    { kind: 'loss', title: 'Perdas e créditos em risco', description: 'Soma das perdas e dos créditos nas mesas em aberto. Uma devolução retira o risco dessa entrada. Os ganhos não descontam outras perdas.' },
    { kind: 'minutes', title: 'Tempo à mesa', description: 'Da reserva do lugar até à saída ou ao fim da partida. A espera conta e cada mesa soma tempo em separado.' },
] as const

function validLimit(value: unknown): value is Limit {
    if (!value || typeof value !== 'object') return false
    const limit = value as Limit
    return Number.isInteger(limit.revision) && limit.revision >= 0 &&
        Number.isFinite(limit.active) && limit.active >= 0 && Number.isFinite(limit.used) && limit.used >= 0 &&
        ((limit.requested === null && limit.effective_at === null) ||
            (limit.requested !== null && Number.isFinite(limit.requested) && limit.requested > limit.active &&
                typeof limit.effective_at === 'string' && Number.isFinite(Date.parse(limit.effective_at))))
}

export default async function PlayerLimitsPage() {
    const { supabase, user } = await dashboardSession()
    const { data, error } = await supabase.rpc('get_player_limits')
    const limits = data?.limits
    const available = !error && controls.every(({ kind }) => validLimit(limits?.[kind]))
    return <section className="mx-auto max-w-2xl space-y-6">
        <header className="space-y-2">
            <h1 className="text-3xl font-bold">Limites e segurança</h1>
            <p>Defina até onde pretende jogar com créditos de demonstração. Pode fazê-lo antes da primeira mesa.</p>
        </header>
        <PlayerMfa key={user.id} userId={user.id} />
        <div className="space-y-2">
            <h2 className="text-xl font-semibold">Últimas 24 horas</h2>
            <p>A cada nova entrada, o servidor verifica as 24 horas anteriores. Ao atingir um limite, pode terminar as partidas em curso e recuperar a ligação.</p>
            <p>Reduções são imediatas. Use zero para impedir novas entradas. Os aumentos exigem o segundo factor e só entram em vigor 24 horas após o pedido.</p>
            <Link href="/dashboard/responsible" className="inline-block underline">Activar uma pausa ou consultar a elegibilidade</Link>
        </div>
        {available
            ? controls.map(control => <PlayerLimit key={control.kind} {...control} limit={limits[control.kind]} />)
            : <p role="alert">Não foi possível consultar os limites. Volte a carregar a página ou contacte o apoio.</p>}
        <footer className="flex flex-wrap gap-5">
            <Link href="/dashboard/play" className="underline">Ir para as mesas</Link>
            <Link href="/dashboard/support" className="underline">Contactar o apoio</Link>
        </footer>
    </section>
}
