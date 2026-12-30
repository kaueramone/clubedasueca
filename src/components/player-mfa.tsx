'use client'

import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

type Factor = { id: string; friendly_name?: string }
type Setup = { qr: string; secret: string }
const factorName = 'Clube da Sueca'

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

    useEffect(() => {
        let mounted = true
        const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
            if (session?.user.id !== userId) {
                setSetup(null)
                setCode('')
                setStatus('failed')
            }
        })
        async function load() {
            try {
                const { data, error } = await client.auth.getUser()
                if (error || data.user.id !== userId) throw Error()
                const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel()
                if (assurance.error) throw Error()
                if (!mounted) return
                const verified = data.user.factors?.filter(f => f.factor_type === 'totp' && f.status === 'verified') ?? []
                setFactors(verified)
                setSelected(verified[0]?.id ?? '')
                setStatus(verified.length && assurance.data.currentLevel === 'aal2' ? 'verified' : 'pending')
            } catch {
                if (mounted) setStatus('failed')
            }
        }
        void load()
        return () => { mounted = false; subscription.unsubscribe() }
    }, [client, userId])

    async function enrol() {
        if (submitting.current) return
        submitting.current = true
        setBusy(true)
        setError('')
        try {
            const { data, error } = await client.auth.getUser()
            if (error || data.user.id !== userId) throw Error()
            const factors = data.user.factors ?? []
            if (factors.some(f => f.status === 'verified')) throw Error()
            // Only discard an unfinished setup from this screen. Never replace a verified factor.
            for (const factor of factors) {
                if (factor.factor_type === 'totp' && factor.status === 'unverified' && factor.friendly_name === factorName) {
                    const removed = await client.auth.mfa.unenroll({ factorId: factor.id })
                    if (removed.error) throw Error()
                }
            }
            const result = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: factorName, issuer: factorName })
            if (result.error) throw Error()
            const { qr_code: qr, secret } = result.data.totp
            setSetup({ qr: qr.startsWith('data:image/svg+xml') ? qr : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qr), secret })
            setSelected(result.data.id)
        } catch {
            setError('Não foi possível iniciar a configuração. Recarregue a página para confirmar a conta.')
        } finally {
            submitting.current = false
            setBusy(false)
        }
    }

    async function verify(event: React.FormEvent) {
        event.preventDefault()
        if (submitting.current || !selected || !/^\d{6}$/.test(code)) return
        submitting.current = true
        setBusy(true)
        setError('')
        try {
            const result = await client.auth.mfa.challengeAndVerify({ factorId: selected, code })
            if (result.error) {
                setError('Não foi possível confirmar o código. Verifique a hora do telemóvel e use um código novo.')
                return
            }
            setSetup(null)
            const { data, error } = await client.auth.getUser()
            const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel()
            if (error || data.user.id !== userId || assurance.data?.currentLevel !== 'aal2' ||
                !data.user.factors?.some(f => f.id === selected && f.factor_type === 'totp' && f.status === 'verified')) throw Error()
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
        {status === 'verified' && <p role="status" className="text-success">Segundo factor confirmado nesta sessão.</p>}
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
