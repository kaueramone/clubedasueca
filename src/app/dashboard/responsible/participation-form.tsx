'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { updateParticipation } from './actions'

export function ParticipationForm() {
    const [state, action, pending] = useActionState(updateParticipation, {})
    return <div className="space-y-8">
        <form action={action} className="space-y-4 rounded-xl border border-border p-5">
            <h2 className="text-xl font-bold">Elegibilidade para demonstração</h2>
            <p>Além da declaração, as mesas online e a adição de créditos exigem o segundo factor em <Link href="/dashboard/limits" className="underline">Segurança e limites</Link> e a <Link href="/p/kyc" className="underline">aprovação do documento</Link>. O país declarado não comprova a residência nem a localização.</p>
            <label className="flex items-start gap-3"><input type="checkbox" name="territory" required className="mt-1" />Declaro residir em Moçambique e participar a partir de Moçambique.</label>
            <label className="flex items-start gap-3"><input type="checkbox" name="terms" required className="mt-1" /><span>Aceito os <Link href="/p/termos" className="underline">Termos e Condições de demonstração</Link> (11/10/2026). Compreendo que os créditos não têm valor monetário.</span></label>
            <button name="action" value="confirm" disabled={pending} className="rounded-lg bg-primary px-4 py-3 text-white disabled:opacity-50">Confirmar declaração</button>
        </form>
        <form action={action} className="space-y-4 rounded-xl border border-border p-5">
            <h2 className="text-xl font-bold">Pausar a participação online</h2>
            <p>A pausa bloqueia jogadas manuais, novas mesas e adição de créditos. Pode consultar a conta, contactar o apoio e usar o treino local.</p>
            <p>Se a mesa ainda estiver em espera quando a pausa for aplicada, sai e recupera a entrada. Se criou a mesa, ela é cancelada e todos recuperam a entrada.</p>
            <p>Se a partida já tiver começado, continua com jogadas automáticas. A pausa não anula a partida nem devolve a entrada.</p>
            <p>O prazo não pode ser reduzido. Uma nova pausa só mantém ou prolonga a data final.</p>
            <label htmlFor="pause-days" className="block">Prazo</label>
            <select id="pause-days" name="days" className="w-full rounded-lg border border-border bg-background p-3" defaultValue="7">
                {[1, 7, 30, 90, 365].map(days => <option key={days} value={days}>{days} {days === 1 ? 'dia' : 'dias'}</option>)}
            </select>
            <button name="action" value="pause" disabled={pending} className="rounded-lg border border-accent px-4 py-3 disabled:opacity-50">Activar pausa</button>
        </form>
        <p role="status" aria-live="polite">{state.error || state.success || (pending ? 'A guardar…' : '')}</p>
    </div>
}
