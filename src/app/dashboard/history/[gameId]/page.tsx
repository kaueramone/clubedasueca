import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { cardLabel, type TablePlayer } from '@/features/game/table-state'
import { recallGame } from '@/features/game/recall'

const credits = new Intl.NumberFormat('pt-MZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const localTime = new Intl.DateTimeFormat('pt-MZ', { timeZone: 'Africa/Maputo', dateStyle: 'medium', timeStyle: 'medium' })

export default async function GameRecall({ params }: { params: Promise<{ gameId: string }> }) {
    const { gameId } = await params
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(gameId)) notFound()
    const client = await createClient()
    const { data: { user } } = await client.auth.getUser()
    if (!user) redirect('/login')
    const { data: snapshot, error } = await client.rpc('get_table_state', { p_game_id: gameId })
    const players: TablePlayer[] = snapshot?.players ?? []
    const game = snapshot?.game
    const me = players.find(p => p.user_id === user.id)
    if (error || !me || game?.status !== 'finished') notFound()
    const [moves, receipt] = await Promise.all([
        client.from('game_moves').select('player_id,card,trick_number,automatic,played_at')
            .eq('game_id', gameId).order('trick_number').order('played_at').limit(41),
        client.from('game_receipts').select('received,table_fee,balance_after')
            .eq('user_id', user.id).eq('game_id', gameId).maybeSingle(),
    ])
    const tricks = recallGame(game, players, moves.data ?? [])
    const name = (id: string) => {
        const seat = players.find(p => p.user_id === id)!
        return `${seat.team}${1 + Math.floor(seat.position / 2)} · ${id === user.id ? 'Eu' : seat.profiles?.username || 'Jogador'}`
    }
    const result = game.winner_team === 'Draw' ? 'Empate' : game.winner_team === me.team ? 'Vitória' : 'Derrota'

    return <article className="mx-auto max-w-3xl space-y-6">
        <Link href="/dashboard/history" className="text-sm underline underline-offset-4">Voltar ao histórico</Link>
        <header className="space-y-2">
            <p className="text-sm font-bold uppercase tracking-widest text-accent">Sueca · Repetição da partida</p>
            <h1 className="text-2xl font-bold">{result} · A {game.score_a} — {game.score_b} B</h1>
            <p className="text-sm">Equipa {me.team} · Trunfo {game.trump_card ? cardLabel(game.trump_card) : 'não registado'}</p>
            {tricks && <p className="text-sm">Primeira carta em {localTime.format(new Date(tricks[0].cards[0].played_at))} · Maputo</p>}
            <p className="break-all text-xs text-muted-foreground">Mesa {gameId}</p>
        </header>
        <section className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="font-bold">Créditos fictícios</h2>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                {[
                    ['Entrada', game.stake], ['Total da mesa', game.stake * 4],
                    ['Comissão da mesa', receipt.data?.table_fee],
                    [game.winner_team === 'Draw' ? 'Devolução' : 'Prémio recebido', receipt.data?.received],
                    ['Saldo após a partida', receipt.data?.balance_after],
                ].map(([label, amount]) => <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-bold tabular-nums">{amount == null ? '—' : credits.format(amount)}</dd>
                </div>)}
            </dl>
            {!receipt.data && <p role="status" className="text-sm">Recibo indisponível. O saldo atual não representa o saldo histórico.</p>}
        </section>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={`/dashboard/support?mesa=${gameId}`}>Comunicar uma suspeita ou contestar o resultado</Link>
        <section className="space-y-3">
            <h2 className="text-lg font-bold">Vazas por ordem de jogo</h2>
            {!tricks ? <p role="alert">Não foi possível confirmar a sequência completa de cartas e a pontuação. Contacte o suporte com a referência da mesa.</p> :
                tricks.map(trick => <details key={trick.number} className="rounded-xl border border-border bg-card p-4">
                    <summary className="cursor-pointer font-semibold">
                        Vaza {trick.number} · {name(trick.winner.user_id)} · {trick.points} pontos
                        <span className="ml-3 text-sm text-muted-foreground">A {trick.score.A} — {trick.score.B} B</span>
                    </summary>
                    <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm">
                        {trick.cards.map(m => <li key={m.card}>
                            <span className="break-words">{name(m.player_id)} · <strong>{cardLabel(m.card)}</strong></span>
                            {m.automatic === true && ' · Automática por tempo esgotado'}
                            {m.automatic === null && ' · Origem não registada'}
                            {m.player_id === trick.winner.user_id && <span className="font-bold text-accent"> · Ganhou a vaza</span>}
                        </li>)}
                    </ol>
                </details>)}
        </section>
    </article>
}
