export function OnlineCounter({ count }: { count: number | null }) {
    if (count === null) return null
    return (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-white/80">
            <span className="size-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden />
            {count.toLocaleString('pt-MZ')} {count === 1 ? 'activo' : 'activos'} · 2 min
        </span>
    )
}
