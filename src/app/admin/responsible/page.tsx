import { createClient } from '@/lib/supabase/server'

type Control = { user_id: string; declared_country: string | null; terms_version: string | null; excluded_until: string | null }
export default async function Page() {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('admin_participation_controls')
    return <section className="space-y-5">
        <h1 className="text-3xl font-bold">Participação responsável — auditoria</h1>
        <p>Últimas 100 contas com declarações ou pausas. Consulta restrita a administradores activos. Uma declaração não equivale a KYC. Os prazos não podem ser reduzidos por esta interface.</p>
        {error ? <p role="alert">Consulta indisponível ou sem permissão.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <caption className="sr-only">Declarações e pausas de participação</caption>
            <thead><tr>{['Conta', 'País declarado', 'Versão aceite', 'Pausa até (UTC)'].map(label => <th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
            <tbody>{(data as Control[] || []).map(row => <tr key={row.user_id} className="border-t border-border"><td className="p-3">{row.user_id}</td><td className="p-3">{row.declared_country || 'Por confirmar'}</td><td className="p-3">{row.terms_version || 'Por confirmar'}</td><td className="p-3">{row.excluded_until || 'Sem pausa'}</td></tr>)}</tbody>
        </table></div>}
    </section>
}
