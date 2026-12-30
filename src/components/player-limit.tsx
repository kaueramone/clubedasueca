'use client'

import { useActionState } from 'react'
import { changePlayerLimit } from '@/app/dashboard/limits/actions'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

export type Limit = {
    active: number
    used: number
    requested: number | null
    effective_at: string | null
    revision: number
}

type Props = {
    kind: 'stake' | 'loss' | 'minutes'
    title: string
    description: string
    limit: Limit
}

const decimal = new Intl.NumberFormat('pt-MZ', { maximumFractionDigits: 2 })
const localTime = new Intl.DateTimeFormat('pt-MZ', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Africa/Maputo' })

export function PlayerLimit({ kind, title, description, limit }: Props) {
    const [state, action, pending] = useActionState(changePlayerLimit, {})
    const minutes = kind === 'minutes'
    const unit = minutes ? 'minutos' : 'créditos'
    const label = 'limit-' + kind
    return <Card className="space-y-3 p-5">
        <h3 id={label} className="text-lg font-semibold">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
        <p><strong>{decimal.format(limit.used)}</strong> de {decimal.format(limit.active)} {unit}</p>
        {limit.requested !== null && limit.effective_at && <p className="rounded-md bg-muted p-3 text-sm">
            Aumento para {decimal.format(limit.requested)} {unit} em {localTime.format(new Date(limit.effective_at))} (Maputo).
            Para cancelar o aumento, guarde o limite actual.
        </p>}
        <form action={action} aria-labelledby={label} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="revision" value={limit.revision} />
            <label className="min-w-36 flex-1 space-y-1 text-sm">
                <span>Limite em {unit}</span>
                <Input key={limit.revision} type="number" name="value" defaultValue={limit.active} required min={0}
                    max={minutes ? 1440 : 100000} step={minutes ? 1 : 0.01} inputMode={minutes ? 'numeric' : 'decimal'} />
            </label>
            <Button type="submit" disabled={pending}>{pending ? 'A guardar…' : 'Guardar limite'}</Button>
        </form>
        {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}
        {state.success && <p role="status" className="text-sm text-success">{state.success}</p>}
    </Card>
}
