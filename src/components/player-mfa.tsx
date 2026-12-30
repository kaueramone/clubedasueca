'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { confirmPlayer, enrolPlayer, playerAssurance } from '@/lib/player-mfa'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

type Factor = { id: string; friendly_name?: string }
type Setup = { qr: string; secret: string }

export function PlayerMfa({ userId }: { userId: string }) {
    const router = useRouter()
    const [client] = useState(createClient)
    const [factors, setFactors] = useState<Factor[]>([])
    const [selected, setSelected] = useState('')
    const [setup, setSetup] = useState<Setup | null>(null)
    const [status, setStatus] = useState<'loading' | 'failed' | 'pending' | 'verified'>('loading')
    const [code, setCode] = useState('')
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const submitting = useRef(false)
    const invalidated = useRef(false)

    useEffect(() => {
        let mounted = true
        invalidated.current = false
        const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
            if (session?.user.id !== userId) {
                invalidated.current = true
                setSetup(null)
                setCode('')
                setSelected('')
                setFactors([])
                setError('')
                setStatus('failed')
            }
        })
        async function load() {
            try {
                const { factors, verified } = await playerAssurance(client.auth, userId)
                if (!mounted || invalidated.current) return
                setFactors(factors)
                setSelected(factors[0]?.id ?? '')
                setStatus(verified ? 'verified' : 'pending')
            } catch {
                if (mounted) setStatus('failed')
            }
        }
        void load()
        return () => { mounted = false; invalidated.current = true; subscription.unsubscribe() }
    }, [client, userId])

    async function enrol() {
        if (submitting.current || invalidated.current) return
        submitting.current = true
        setBusy(true)
        setError('')
        try {
            const { factorId, qr, secret } = await enrolPlayer(client.auth, userId)
            if (invalidated.current) return
            setSetup({ qr, secret })
            setSelected(factorId)
        } catch {
            setError('Não foi possível iniciar a configuração. Recarregue a página para confirmar a conta.')
        } finally {
            submitting.current = false
            setBusy(false)
        }
    }

    async function verify(event: React.FormEvent) {
        event.preventDefault()
        if (submitting.current || invalidated.current || !selected || !/^\d{6}$/.test(code)) return
        submitting.current = true
        setBusy(true)
        setError('')
        try {
            const confirmed = await confirmPlayer(client.auth, userId, selected, code)
            if (invalidated.current) return
            if (!confirmed) {
                setError('Não foi possível confirmar o código. Verifique a hora do telemóvel e use um código novo.')
                return
            }
            setSetup(null)
            setStatus('verified')
            router.refresh()
        } catch {
            setSetup(null)
            setStatus('failed')
        } finally {
            setCode('')
            submitting.current = false
            setBusy(false)
        }
    }

    return <Card className="space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><ShieldCheck aria-hidden className="size-5" />Segundo factor</h2>
        {status === 'loading' && <p role="status">A verificar a sessão…</p>}
        {status === 'failed' && <p role="alert">Não foi possível confirmar a sessão. Volte a entrar na conta.</p>}
        {status === 'verified' && <>
            <p role="status" className="text-success">Segundo factor confirmado nesta sessão.</p>
            <Link href="/dashboard/profile#documento" className="inline-block underline">Consultar ou enviar o documento de identificação</Link>
        </>}
        {status === 'pending' && <>
            <p>Use uma aplicação de autenticação no seu telemóvel. Nunca partilhe códigos, a chave ou o QR com o apoio.</p>
            {!selected && <Button onClick={enrol} disabled={busy}>{busy ? 'A preparar…' : 'Configurar autenticador'}</Button>}
            {setup && <div className="space-y-3">
                <p>Adicione uma conta no autenticador e leia este QR.</p>
                <Image src={setup.qr} width={220} height={220} unoptimized alt="QR privado para associar a conta" className="rounded-lg bg-white p-3" />
                <details>
                    <summary className="cursor-pointer underline">Introduzir a chave manualmente</summary>
                    <code className="mt-2 block select-all break-all rounded bg-muted p-3">{setup.secret}</code>
                </details>
            </div>}
            {selected && <form method="post" onSubmit={verify} className="space-y-3">
                {factors.length > 1 && <label className="block">Autenticador
                    <select className="block w-full rounded border bg-background p-2" value={selected} disabled={busy}
                        onChange={event => { setSelected(event.target.value); setCode('') }}>
                        {factors.map((factor, index) => <option key={factor.id} value={factor.id}>
                            {factor.friendly_name || `Autenticador ${index + 1}`}
                        </option>)}
                    </select>
                </label>}
                <label className="block space-y-1">
                    <span>Código do autenticador</span>
                    <Input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
                        disabled={busy} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                        className="max-w-48 text-lg tracking-widest" placeholder="000000" />
                </label>
                <Button type="submit" disabled={busy || code.length !== 6}>{busy ? 'A confirmar…' : 'Confirmar código'}</Button>
            </form>}
        </>}
        {error && <p role="alert" className="text-danger">{error}</p>}
    </Card>
}
