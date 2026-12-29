'use client'

import Link from 'next/link'
import { useActionState, useEffect, useState } from 'react'
import { Clock3, Shuffle } from 'lucide-react'
import { settlementAmounts } from '@/features/game/settlement'
import { randomTableAction, type RandomTableState } from './random-table-action'

const notices = {
    idle: '',
    empty: 'Não há mesas abertas com lugar e entrada compatível com o seu saldo de teste.',
    limited: 'Atingiu o limite de propostas. Aguarde um minuto antes de voltar a procurar.',
    expired: 'O prazo da proposta terminou. Pode pedir outra mesa.',
    declined: 'Proposta recusada. Não foram retirados créditos.',
    unavailable: 'Esta mesa já não está disponível. Pode procurar outra.',
}
const primary = 'min-h-11 rounded-xl bg-accent px-4 py-2 text-sm font-bold text-accent-foreground hover:bg-[#eaca73] disabled:opacity-60'
const secondary = 'min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-semibold text-foreground hover:border-accent disabled:opacity-60'
const credits = (value: number) => value.toLocaleString('pt-MZ', { maximumFractionDigits: 2 })
type Proposal = Extract<RandomTableState, { state: 'offered' }>
type ProposalState = Exclude<RandomTableState, Proposal> | (Proposal & { deadline: number })

async function submitProposal(_previous: ProposalState, form: FormData): Promise<ProposalState> {
    const started = performance.now()
    const result = await randomTableAction({ state: 'idle' }, form)
    if (result.state !== 'offered') return result
    // Include transport and session validation in the conservative display.
    // The database checks the original offer and its deadline again on entry.
    const deadline = started + result.remainingMs
    const remainingMs = deadline - performance.now()
    return remainingMs > 0 ? { ...result, deadline, remainingMs } : { state: 'expired' }
}

function TableProposal({ offer, pending }: { offer: Proposal & { deadline: number }; pending: boolean }) {
    const [seconds, setSeconds] = useState(Math.ceil(offer.remainingMs / 1000))
    useEffect(() => {
        // The countdown is indicative. Only the server can decide whether a place is still available.
        const update = () => {
            const left = Math.max(0, Math.ceil((offer.deadline - performance.now()) / 1000))
            setSeconds(left)
            if (left === 0) window.clearInterval(timer)
        }
        const timer = window.setInterval(update, 500)
        document.addEventListener('visibilitychange', update)
        return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', update)
        }
    }, [offer.deadline])

    if (!seconds && !pending) return (
        <>
            <p role="status">{notices.expired}</p>
            <button type="submit" className={primary} name="choice" value="request">Pedir outra proposta</button>
        </>
    )

    const amounts = settlementAmounts(offer.stake)
    return (
        <>
            <input type="hidden" name="offer" value={offer.id} />
            <div role="status" className="space-y-1">
                <h3 className="text-base font-bold [overflow-wrap:anywhere]">Mesa de {offer.host}</h3>
                <p>{offer.occupied}/4 lugares ocupados na consulta. Sem reserva de lugar.</p>
                <p className="font-semibold text-primary">Entrada de {credits(offer.stake)} créditos de teste por jogador</p>
            </div>
            <p className="text-muted-foreground">
                Total de {credits(amounts.pot)} créditos. Taxa simulada de 20% ({credits(amounts.fee)} créditos).
                Cada vencedor recebe {credits(amounts.perWinner)} créditos. Em caso de empate, a entrada é devolvida por inteiro, sem taxa.
            </p>
            <div className="flex items-start gap-2 text-sm">
                <Clock3 size={17} aria-hidden className="mt-0.5 shrink-0 text-primary" />
                <p>Prazo de 60 segundos contado pelo servidor, até às{' '}
                    <time dateTime={offer.expiresAt}>{new Date(offer.expiresAt).toLocaleTimeString('pt-MZ', { timeZone: 'Africa/Maputo', timeStyle: 'medium' })}</time> de Maputo.
                    {' '}<span role="timer" className="font-bold tabular-nums">≈ {seconds} s</span>
                </p>
            </div>
            <p>Jogue de forma justa, sem assistência externa. A entrada só é debitada se confirmar e conseguir lugar.</p>
            <div className="flex flex-wrap gap-2">
                <button type="submit" name="choice" value="accept" className={primary} disabled={pending}>
                    Confirmar entrada · {credits(offer.stake)} créditos
                </button>
                <button type="submit" name="choice" value="decline" className={secondary} disabled={pending}>Recusar</button>
            </div>
        </>
    )
}

export function RandomTable() {
    const [result, submit, pending] = useActionState(submitProposal, { state: 'idle' })
    return (
        <section aria-labelledby="random-table-title" className="min-w-0 space-y-3 rounded-2xl border border-primary/40 bg-card p-5 text-sm leading-6">
            <h2 id="random-table-title" className="flex items-center gap-2 text-lg font-bold">
                <Shuffle aria-hidden className="size-5 text-primary" /> Mesa aleatória
            </h2>
            <p className="text-muted-foreground">A escolha inclui todas as páginas, sem aplicar o filtro de anfitrião. Pedir uma proposta não reserva lugar nem retira créditos de teste.</p>
            <form action={submit} aria-busy={pending} className="space-y-3">
                {result.state === 'offered' ? (
                    <TableProposal key={result.id + result.deadline} offer={result} pending={pending} />
                ) : result.state === 'alreadyAccepted' ? (
                    <p role="status">Já confirmou esta entrada. <Link className="underline" href={`/dashboard/play/${result.gameId}`}>Voltar à mesa</Link></p>
                ) : (
                    <>
                        {result.state === 'error' ? (
                            <p role="alert">{result.message}{' '}
                                <Link className="underline" href="/dashboard/responsible">Participação responsável</Link>
                                {' · '}<Link className="underline" href="/dashboard/history">Ver histórico</Link>
                            </p>
                        ) : notices[result.state] && <p role="status">{notices[result.state]}</p>}
                        {result.state === 'error' && result.retry ? (
                            <>
                                <input type="hidden" name="offer" value={result.retry.id} />
                                <button type="submit" name="choice" value={result.retry.choice} className={primary} disabled={pending}>
                                    {result.retry.choice === 'accept' ? 'Repetir confirmação de entrada' : 'Repetir recusa'}
                                </button>
                            </>
                        ) : (
                            <button type="submit" name="choice" value="request" className={primary} disabled={pending}>Pedir proposta</button>
                        )}
                    </>
                )}
                {pending && <p role="status" className="text-muted-foreground">A verificar a mesa…</p>}
            </form>
        </section>
    )
}
