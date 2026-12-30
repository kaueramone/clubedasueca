import Link from 'next/link'

export function CreditNotice({ error, participation }: { error: string; participation?: boolean }) {
    return (
        <p className="rounded-xl border border-border bg-card p-4" role="status">
            {error}{' '}
            {participation
                ? <Link className="underline" href="/dashboard/responsible">Ver participação responsável</Link>
                : <Link className="underline" href="/dashboard/support">Contactar o apoio</Link>}
        </p>
    )
}
