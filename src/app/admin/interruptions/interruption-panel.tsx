'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { reviewGame } from './actions'
import { reasons, type Reason, type Operation, type Table } from './contract'

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50'
const when = new Intl.DateTimeFormat('pt-MZ', {
    dateStyle: 'short', timeStyle: 'medium', timeZone: 'Africa/Maputo',
})

const result = {
    pause: 'Partida suspensa. O tempo do turno ficou guardado.',
    resume: 'Partida retomada com o tempo que restava.',
    propose_void: 'Proposta registada. A mesa aguarda uma segunda avaliação.',
    void: 'Partida anulada. Os quatro jogadores receberam os créditos de volta.',
}
const failure = {
    invalid: 'Confirme o pedido e o motivo selecionado.',
    denied: 'A sua sessão ou participação nesta mesa impede esta intervenção.',
    changed: 'O turno mudou ou a partida requer reconciliação. Verifique a mesa antes de continuar.',
    unknown: 'Não foi possível confirmar a operação. Consulte a auditoria antes de repetir.',
}

export function InterruptionPanel({ tables }: { tables: Table[] }) {
    const router = useRouter()
    const [busy, transition] = useTransition()
    const [notice, setNotice] = useState('')
    function review(table: Table, operation: Operation, reason: Reason) {
        transition(async () => {
            setNotice('A verificar a mesa…')
            try {
                const state = await reviewGame({
                    game: table.game_id, expected: table.revision, turn: table.turn_started_at,
                    operation, reason, request: crypto.randomUUID(),
                })
                const message = state === 'accepted' ? result[operation] : failure[state]
                setNotice(`Mesa ${table.game_id.slice(0, 8)} · ${message}`)
            } catch {
                setNotice(failure.unknown)
            }
            router.refresh()
        })
    }

    return <section className="space-y-4" aria-label="Mesas em jogo" aria-busy={busy}>
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold">Mesas em jogo</h2>
            <button type="button" className={button} disabled={busy}
                onClick={() => transition(() => { setNotice(''); router.refresh() })}>
                <RefreshCw className="size-4" aria-hidden="true" />Atualizar
            </button>
        </div>
        <p role="status" className="text-sm font-semibold empty:hidden">{notice}</p>
        {!tables.length && <p>Nenhuma mesa disponível para intervenção nesta consulta.</p>}
        {tables.map(table => {
            const held = !!table.suspended_at
            const proposed = table.operation === 'propose_void'
            const propose = table.operation === 'pause' && table.own_review === true
            const approve = proposed && table.own_review === false && !!table.reason
            const status = proposed ? 'Anulação proposta' : held ? 'Suspensa' : 'Em curso'
            return <article key={`${table.game_id}-${table.revision}-${table.turn_started_at}`}
                className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm sm:p-5">
                <header className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="break-all font-semibold">Mesa {table.game_id}</h3>
                    <span className={held ? 'font-bold text-primary' : 'font-semibold'}>{status}</span>
                </header>
                <p className="text-muted-foreground">Entrada de {table.stake.toFixed(2)} créditos de teste · Revisão {table.revision}</p>
                {held && table.suspended_at && table.reason && <p>
                    {reasons[table.reason]} · Suspensa em {when.format(Date.parse(table.suspended_at))} (Maputo)
                    {' · '}{table.seconds_left} s restantes
                </p>}
                {!held && table.turn_started_at && <p>Início do turno às {when.format(Date.parse(table.turn_started_at))} (Maputo)</p>}
                {held && !propose && !approve && <p className="text-muted-foreground">{proposed
                    ? 'Outro administrador deve avaliar a sua proposta.'
                    : 'Apenas quem suspendeu esta partida pode propor a anulação.'}</p>}
                <div className="flex flex-wrap items-end gap-3">
                    {(!held || propose) && <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
                        event.preventDefault()
                        const reason = new FormData(event.currentTarget).get('reason')
                        if (typeof reason === 'string') review(table, propose ? 'propose_void' : 'pause', reason as Reason)
                    }}>
                        <label className="min-w-0 font-semibold">Motivo {held ? 'da anulação' : 'da suspensão'}
                            <select className="mt-1 block min-h-11 w-full rounded-lg border border-border bg-background px-2 font-normal"
                                required name="reason" disabled={busy} defaultValue="">
                                <option value="" disabled>Escolha o motivo</option>
                                {(propose ? ['irrecoverable', 'invalid_state'] as const : ['outage', 'clock', 'integrity'] as const)
                                    .map(item => <option key={item} value={item}>{reasons[item]}</option>)}
                            </select>
                        </label>
                        <button className={button} type="submit" disabled={busy || (!held && !table.turn_started_at)}>
                            {propose ? 'Propor anulação' : 'Suspender'}
                        </button>
                    </form>}
                    {held && <button className={button} type="button" disabled={busy}
                        onClick={() => review(table, 'resume', 'recovered')}>
                        {proposed ? 'Recusar anulação e retomar' : 'Retomar partida'}
                    </button>}
                </div>
                {approve && <form className="space-y-3 border-t border-border pt-3" onSubmit={event => {
                    event.preventDefault()
                    if (table.reason) review(table, 'void', table.reason)
                }}>
                    <label className="flex items-start gap-3 leading-6">
                        <input type="checkbox" required disabled={busy} className="mt-1 size-4 shrink-0" />
                        Confirmo o motivo após revisão independente. A anulação é definitiva e devolve {table.stake.toFixed(2)} créditos de teste a cada jogador.
                    </label>
                    <button className={button + ' text-destructive'} type="submit" disabled={busy}>Anular e devolver entradas</button>
                </form>}
            </article>
        })}
    </section>
}
