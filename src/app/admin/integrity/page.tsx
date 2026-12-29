import { ChevronDown, Repeat2, Swords, UsersRound } from 'lucide-react'
import { RefreshOverview } from '@/components/admin/overview-controls'
import { getFairPlaySignals } from '../actions'

export const dynamic = 'force-dynamic'

const categories = [
    { key: 'partners', name: 'Mesma dupla', icon: UsersRound, detail: 'Duas contas jogaram juntas, mesmo quando mudaram de lugar ou de equipa.' },
    { key: 'opponents', name: 'Adversários repetidos', icon: Swords, detail: 'Duas contas jogaram em equipas opostas, mesmo com parceiros diferentes.' },
    { key: 'rematch', name: 'Mesmas duas duplas', icon: Repeat2, detail: 'Os mesmos quatro jogadores mantiveram as parcerias e voltaram a enfrentar-se.' },
] as const

const when = new Intl.DateTimeFormat('pt-MZ', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Africa/Maputo',
})

function seats([a, b, c, d]: number[]) {
    return c ? `${a} e ${b} contra ${c} e ${d}` : `${a} e ${b}`
}

export default async function IntegrityPage() {
    const report = await getFairPlaySignals().catch(() => null)

    return (
        <div className="mx-auto max-w-5xl space-y-6 [--font-serif:var(--font-playfair)]">
            <header className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <p className="mb-2 text-xs font-semibold tracking-widest text-primary uppercase">Administração · Revisão humana</p>
                    <h1 className="font-serif text-3xl font-bold sm:text-4xl">Integridade das mesas</h1>
                </div>
                <RefreshOverview />
            </header>
            <div className="space-y-2 rounded-xl border-l-4 border-accent bg-card p-5 text-sm leading-6">
                <p>Assinalamos padrões em <strong>cinco ou mais mesas terminadas</strong> com quatro lugares válidos, abertas nos últimos sete dias.</p>
                <p>Uma repetição pode ocorrer entre amigos ou com poucas mesas disponíveis. É um motivo para rever o contexto. Não prova conluio nem desencadeia sanções automáticas.</p>
            </div>
            {!report ? (
                <p role="alert" className="rounded-xl border border-border p-4">Consulta indisponível. Confirme o acesso administrativo e tente actualizar os dados.</p>
            ) : (
                <>
                    <div className="space-y-2 text-sm text-muted-foreground">
                        <p><strong className="text-foreground">{report.reviewed.toLocaleString('pt-MZ')} mesas analisadas</strong> · {when.format(new Date(report.from_at))} a {when.format(new Date(report.as_of))} · Maputo</p>
                        {report.excluded > 0 && <p role="status">{report.excluded} mesas excluídas com lugares em falta ou equipas inconsistentes. Reveja a qualidade dos registos.</p>}
                    </div>
                    <nav aria-label="Padrões a rever" className="grid gap-3 sm:grid-cols-3">
                        {categories.map(({ key, name, icon: Icon }) => (
                            <a key={key} href={`#${key}`} className="rounded-2xl border border-border bg-card p-4 hover:border-accent">
                                <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                                    {name} <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                                </span>
                                <strong className="mt-2 block text-3xl tabular-nums">{report[key].toLocaleString('pt-MZ')}</strong>
                            </a>
                        ))}
                    </nav>
                    <details className="group rounded-xl border border-border p-4">
                        <summary className="flex cursor-pointer items-center justify-between gap-3 font-semibold">
                            Como rever um sinal <ChevronDown aria-hidden className="size-5 group-open:rotate-180" />
                        </summary>
                        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
                            <li>Compare as referências antes de abrir um caso. A mesma mesa pode contribuir para vários sinais. Os lugares 1 a 4 correspondem às posições internas 0 a 3.</li>
                            <li>Peça a um revisor autorizado que confira os lugares, as jogadas automáticas, as interrupções e os resultados das mesas no registo de jogo.</li>
                            <li>Registe as referências, a explicação alternativa e a conclusão no processo de revisão. Submeta suspeitas fundamentadas a uma segunda análise.</li>
                        </ol>
                    </details>
                    {categories.map(({ key, name, detail }) => {
                        const rows = report.signals.filter(row => row.kind === key)
                        return (
                            <section id={key} key={key} className="scroll-mt-4 space-y-3">
                                <h2 className="text-xl font-bold">{name}</h2>
                                <p className="text-sm text-muted-foreground">{detail}</p>
                                {report[key] > rows.length && <p className="text-sm">A mostrar os {rows.length} padrões mais frequentes de {report[key]}.</p>}
                                {!rows.length ? (
                                    <p className="rounded-xl border border-border p-4 text-sm">Nenhum padrão atingiu o limiar nesta categoria.</p>
                                ) : (
                                    <div className="divide-y divide-border rounded-xl border border-border bg-card">
                                        {rows.map(({ games, samples }) => {
                                            const last = samples[0]
                                            return (
                                                <details key={`${last.game_id}-${last.seats.join('-')}`} className="group p-4">
                                                    <summary className="flex cursor-pointer items-center gap-3">
                                                        <span className="flex flex-1 flex-wrap items-baseline justify-between gap-2">
                                                            <strong>{games} mesas</strong>
                                                            <span className="text-sm text-muted-foreground">Última mesa · Lugares {seats(last.seats)} · {when.format(new Date(last.opened_at))}</span>
                                                        </span>
                                                        <ChevronDown aria-hidden className="size-5 shrink-0 group-open:rotate-180" />
                                                    </summary>
                                                    <p className="mt-5 text-sm font-semibold">Mesas mais recentes, por hora de abertura em Maputo</p>
                                                    <ul className="mt-2 divide-y divide-border text-sm">
                                                        {samples.map(sample => (
                                                            <li key={sample.game_id} className="flex flex-wrap justify-between gap-2 py-3">
                                                                <span>{when.format(new Date(sample.opened_at))} · Lugares {seats(sample.seats)}</span>
                                                                <code className="break-all text-xs text-muted-foreground">{sample.game_id}</code>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </details>
                                            )
                                        })}
                                    </div>
                                )}
                            </section>
                        )
                    })}
                </>
            )}
        </div>
    )
}
