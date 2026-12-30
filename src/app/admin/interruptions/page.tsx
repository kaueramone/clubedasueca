import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { validId, type Table } from './contract'
import { InterruptionPanel } from './interruption-panel'

export const dynamic = 'force-dynamic'

export default async function InterruptionsPage({ searchParams }: {
    searchParams: Promise<{ game?: string; page?: string }>
}) {
    const params = await searchParams
    const game = typeof params.game === 'string' ? params.game.trim() : ''
    const invalid = !!game && !validId(game)
    const requested = Number(params.page)
    const page = !game && Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 5001) : 1
    const client = await createClient()
    // This RPC returns a restricted view for active MFA administrators only.
    const result = invalid ? null : await client.rpc('admin_game_interruptions', {
        p_game: game || null, p_offset: (page - 1) * 20,
    })
    const rows: Table[] | null = result && !result.error && Array.isArray(result.data) ? result.data : null
    return <div className="mx-auto max-w-5xl space-y-6 [--font-serif:var(--font-playfair)]">
        <header className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-primary">Administração · Mesas online</p>
            <h1 className="font-serif text-3xl font-bold sm:text-4xl">Interrupções de partidas</h1>
            <p className="text-sm leading-6 text-muted-foreground">A suspensão preserva as mãos e o tempo do turno. Só quem suspendeu pode propor a anulação. Outro administrador deve confirmar o motivo antes da devolução dos quatro valores de entrada.</p>
            <p className="text-sm leading-6 text-muted-foreground">As mesas em que participa ficam de fora. As operações ficam registadas na <Link href="/admin/audit" className="underline underline-offset-4">auditoria</Link>.</p>
        </header>
        <form action="/admin/interruptions" method="get" className="flex flex-wrap items-end gap-3 text-sm">
            <label className="min-w-0 flex-auto font-semibold">Identificador da mesa
                <input name="game" defaultValue={game} key={game} maxLength={36} autoComplete="off"
                    placeholder="Todas as mesas em jogo"
                    className="mt-1 block min-h-11 w-full rounded-lg border border-border bg-card px-3 font-normal" />
            </label>
            <button type="submit" className="min-h-11 rounded-lg bg-primary px-4 font-bold text-primary-foreground">Consultar</button>
            {game && <Link className="inline-flex min-h-11 items-center underline" href="/admin/interruptions">Mostrar todas</Link>}
        </form>
        {invalid ? <p role="alert">Indique o identificador completo da mesa.</p>
            : !rows ? <p role="alert">Não foi possível consultar as mesas. Confirme a sessão e o segundo fator.</p>
            : <InterruptionPanel tables={rows.slice(0, 20)} />}
        {!game && rows && (page > 1 || rows.length > 20) &&
            <nav aria-label="Paginação das mesas em jogo" className="flex items-center gap-5">
                {page > 1 && <Link prefetch={false} href={`?page=${page - 1}`}>Anterior</Link>}
                <span>Página {page}</span>
                {page < 5001 && rows.length > 20 && <Link prefetch={false} href={`?page=${page + 1}`}>Seguinte</Link>}
            </nav>}
    </div>
}
