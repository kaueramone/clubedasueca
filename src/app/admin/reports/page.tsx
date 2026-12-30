import { ReportPanel } from './report-panel'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
    const client = await createClient()
    const { data, error } = await client.rpc('get_participation_controls')
    const now = Date.parse(data?.server_now)
    if (error || !Number.isFinite(now))
        return <p role="alert">Não foi possível confirmar a hora do servidor. Volte a abrir os relatórios.</p>
    const yesterday = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Africa/Maputo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now - 86400000)

    return <div className="mx-auto max-w-5xl space-y-6 [--font-serif:var(--font-playfair)]">
        <header className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Administração · Fiscalização</p>
            <h1 className="font-serif text-3xl font-bold sm:text-4xl">Relatórios de integridade</h1>
            <p className="text-sm leading-6 text-muted-foreground">Mesas terminadas da demonstração, por data de abertura nos últimos 90 dias completos de Maputo. Os totais excluem identificadores, mensagens e documentos.</p>
        </header>
        <details className="rounded-xl border border-border bg-card p-5 text-sm leading-6">
            <summary className="cursor-pointer font-semibold">Como interpretar os indicadores</summary>
            <p className="mt-3">Contamos duplas e confrontos a partir de cinco partidas. A troca de lugares ou de lados mantém a dupla. Um grupo que altera parcerias conta em separado a partir de cinco encontros.</p>
            <p className="mt-2">Um confronto fica concentrado se cinco mesas abrirem em até uma hora. Há domínio se a mesma dupla vencer pelo menos 80% das partidas do confronto, incluindo empates no total. Os indicadores podem sobrepor-se. Não some os totais para estimar pessoas ou casos.</p>
        </details>
        <ReportPanel yesterday={yesterday} />
    </div>
}

