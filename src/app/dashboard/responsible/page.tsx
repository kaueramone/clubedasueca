import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ParticipationForm } from './participation-form'

export default async function ResponsiblePage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) redirect('/login')
    const { data, error } = await supabase.rpc('get_participation_controls')
    return <section className="mx-auto max-w-2xl space-y-6">
        <h1 className="text-3xl font-bold">Participação responsável</h1>
        <p>Saldo fictício, participação para maiores de 18 anos em Moçambique.</p>
        {error ? <p role="alert">Controlos temporariamente indisponíveis. Não é possível confirmar o estado da pausa. Contacte o apoio.</p> : <>
            <p>Declaração territorial: {data?.declared_country === 'MZ' ? 'Moçambique (autodeclaração)' : 'por confirmar'}.</p>
            <p>Pausa até: {data?.excluded_until ? new Intl.DateTimeFormat('pt-MZ', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Africa/Maputo' }).format(new Date(data.excluded_until)) + ' (hora de Moçambique)' : 'nenhuma pausa registada'}.</p>
            <ParticipationForm />
        </>}
        <Link href="/dashboard/support" className="underline">Contactar o apoio ou apresentar reclamação</Link>
        <p><Link href="/p/jogo-responsavel" className="underline">Política de Jogo Responsável</Link></p>
    </section>
}
