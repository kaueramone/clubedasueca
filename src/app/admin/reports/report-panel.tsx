'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Download, FileSearch, ScanSearch } from 'lucide-react'
import { inspectPeriod } from './actions'
import { metrics, type Operation, type Report } from './contract'

const groups = [
    ['Cobertura', ['finished', 'included', 'excluded', 'ties']],
    ['Padrões de jogo', ['pairs', 'rematches', 'rapid', 'dominant', 'combined', 'switches']],
    ['Qualidade dos registos', ['automatic', 'incompleteMoves', 'incompleteReceipts']],
] as const
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50'
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-border bg-background px-3'

function download(report: Report) {
    const file = {
        report, fields: metrics,
        scope: 'Demonstração com créditos fictícios. Mesas terminadas, por data de abertura em Maputo.',
        criteria: { minimumGames: 5, maxMinutesForFive: 60, minimumWinPercent: 80, drawsIncluded: true },
        notice: 'Indicadores para revisão humana. A repetição não prova conluio.',
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2) + '\n'], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `sueca-integridade-${report.start}-${report.end}.json`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export function ReportPanel({ yesterday }: { yesterday: string }) {
    const [end, setEnd] = useState(yesterday)
    const [days, setDays] = useState(7)
    const [report, setReport] = useState<Report | null>(null)
    const [reviewed, setReviewed] = useState(false)
    const [notice, setNotice] = useState('')
    const [busy, transition] = useTransition()
    const earliest = new Date(Date.parse(yesterday) - (90 - days) * 86400000).toISOString().slice(0, 10)

    function reset() {
        setReport(null)
        setReviewed(false)
        setNotice('')
    }
    function run(action: Operation) {
        transition(async () => {
            const result = await inspectPeriod(end, days, action, report).catch(() => null)
            if (!result) {
                reset()
                setNotice('Operação indisponível. Confirme o segundo factor e consulte novamente. Os totais podem ter mudado ou a revisão pode ter expirado.')
                return
            }
            setReport(result)
            setReviewed(action !== 'preview')
            if (action === 'export') {
                try {
                    download(result)
                    setNotice('Exportação registada. Confirme que guardou o JSON numa pasta privada.')
                } catch {
                    setNotice('O pedido foi registado, mas o navegador não conseguiu guardar o ficheiro.')
                }
            } else if (action === 'preview') setNotice('Consulta registada. Reveja os dados antes de exportar.')
            else setNotice(action === 'review' ? 'Revisão registada.' : 'Necessidade de segunda análise registada. Encaminhe o caso através do procedimento interno.')
        })
    }

    return <div className="space-y-5">
        <form className="flex flex-wrap items-end gap-4 rounded-xl border border-border bg-card p-5"
            onSubmit={event => { event.preventDefault(); run('preview') }}>
            <label className="min-w-0 flex-1 text-sm font-medium">Último dia completo
                <input type="date" required min={earliest} max={yesterday} value={end} disabled={busy} className={field}
                    onChange={event => { reset(); setEnd(event.target.value) }} />
            </label>
            <label className="min-w-36 flex-1 text-sm font-medium">Período
                <select value={days} disabled={busy} className={field}
                    onChange={event => { reset(); setDays(Number(event.target.value)) }}>
                    <option value="1">1 dia</option><option value="7">7 dias</option><option value="30">30 dias</option>
                </select>
            </label>
            <button disabled={busy} className={button + ' bg-primary text-primary-foreground hover:bg-primary/90'}>
                <FileSearch size={17} />Consultar
            </button>
        </form>
        <p role="status" className="text-sm">{busy ? 'A verificar o acesso e os totais…' : notice}</p>
        {report && <>
            <h2 className="font-serif text-2xl">De {report.start} a {report.end} · Maputo</h2>
            {groups.map(([title, keys]) => <section key={title} className="rounded-xl border border-border bg-card p-5">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-primary">{title}</h3>
                <dl className="grid gap-x-8 sm:grid-cols-2">
                    {keys.map(key => <div key={key} className="flex items-center justify-between gap-4 border-t border-border py-3">
                        <dt className="text-sm">{metrics[key]}</dt>
                        <dd className="text-xl font-semibold tabular-nums">{report[key]}</dd>
                    </div>)}
                </dl>
            </section>)}
            <section className="space-y-3 rounded-xl border border-border bg-card p-5">
                <h3 className="font-semibold">Revisão humana</h3>
                <p className="text-sm leading-6">Confirme os registos incompletos. Considere grupos de amigos, poucas mesas disponíveis e interrupções. Um sinal não prova conluio. As opções abaixo não alteram contas, saldos ou resultados.</p>
                <Link href="/admin/integrity" className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
                    <ScanSearch size={16} />Consultar mesas das últimas 168 horas
                </Link>
                <div className="flex flex-wrap gap-2">
                    <button className={button} disabled={busy || reviewed} onClick={() => run('review')}>Registar revisão</button>
                    <button className={button} disabled={busy || reviewed} onClick={() => run('escalate')}>Assinalar para segunda análise</button>
                    <button className={button} disabled={busy || !reviewed} onClick={() => run('export')}><Download size={16} />Exportar JSON</button>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">Cada passo exige segundo factor e fica registado. Reveja até 15 minutos após a consulta e exporte até 15 minutos após a revisão. Guarde apenas para fiscalização autorizada.</p>
            </section>
        </>}
    </div>
}

