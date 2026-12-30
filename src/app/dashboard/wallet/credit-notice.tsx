import Link from 'next/link'

export function CreditNotice({ error, participation, identity }: { error: string; participation?: boolean; identity?: boolean }) {
    return (
        <p className="rounded-xl border border-border bg-card p-4" role="status">
            {error}{' '}
            {identity ? <span className="mt-2 flex flex-wrap gap-4">
                <Link className="underline" href="/dashboard/limits">Segurança e limites</Link>
                <Link className="underline" href="/dashboard/profile#documento">Ver documento</Link>
            </span> : participation
                ? <Link className="underline" href="/dashboard/responsible">Ver participação responsável</Link>
                : <Link className="underline" href="/dashboard/support">Contactar o apoio</Link>}
        </p>
    )
}
