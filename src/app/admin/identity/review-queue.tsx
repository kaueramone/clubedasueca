'use client'

import { type FormEvent, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { IdentityDocument } from '@/components/dashboard/identity-document'
import { Button } from '@/components/ui/button'
import { DOCUMENT_TYPES, REVIEW_REASONS, type DocumentType, type IdentityRecord } from '@/lib/identity-document'

type QueueItem = { user_id: string; revision: string; document_type: DocumentType; submitted_at: string }

function Decision({ record, userId, onSaved }: { record: IdentityRecord; userId: string; onSaved: () => void }) {
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  if (record.review_status === 'rejected') return null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || !confirmed || !reason) return
    lock.current = true
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/profile/identity', {
        method: 'PATCH', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, revision: record.revision, reason }),
      })
      const data = await response.json()
      if (response.ok && data.reviewed === true) onSaved()
      else setError(data.error || 'Decisão não confirmada. Volte a abrir o documento.')
    } catch { setError('Não foi possível confirmar a decisão. Atualize a fila.') }
    finally { lock.current = false; setBusy(false) }
  }

  return <form className="space-y-4 border-t border-border pt-5" onSubmit={submit}>
    <label className="block text-sm font-semibold">Decisão
      <select value={reason} onChange={event => { setReason(event.target.value); setConfirmed(false); setError('') }}
        required disabled={busy} className="mt-1 w-full rounded-lg border border-border bg-background p-3">
        <option value="">Escolher decisão</option>
        {record.review_status === 'approved'
          ? <option value="revoked">Retirar aprovação</option>
          : <>
            <option value="confirmed" disabled={record.expired || !record.front_url}>Aprovar documento</option>
            {(['unreadable', 'inconsistent', 'invalid'] as const).map(key =>
              <option key={key} value={key}>Recusar · {REVIEW_REASONS[key]}</option>)}
          </>}
      </select>
    </label>
    {reason && <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" required disabled={busy} className="mt-1" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
      {reason === 'confirmed'
        ? 'Conferi a fotografia do titular, as imagens completas, o país, o tipo, o número, o nome, a maioridade, a data de nascimento e a validade.'
        : reason === 'revoked' ? 'Confirmo a retirada da aprovação. A conta fica sem acesso a novas mesas e créditos.' : 'Conferi o motivo da recusa.'}
    </label>}
    <Button type="submit" variant={reason && reason !== 'confirmed' ? 'danger' : 'primary'} disabled={!reason || !confirmed || busy}>
      {busy ? 'A guardar…' : 'Registar decisão'}
    </Button>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </form>
}

export function ReviewQueue({ items }: { items: QueueItem[] }) {
  const router = useRouter()
  const [selected, setSelected] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const active = items.find(item => item.revision === selected)
  function refresh() {
    setSelected(null)
    router.refresh()
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-sm">{message}</p>
      <Button variant="outline" type="button" onClick={refresh}>{active ? 'Fechar e atualizar fila' : 'Atualizar fila'}</Button>
    </div>
    {active ? <IdentityDocument key={active.revision} userId={active.user_id} review={record =>
      record.revision === active.revision
        ? <Decision key={record.revision + record.review_status} record={record} userId={active.user_id} onSaved={() => {
          setMessage('Decisão registada.')
          refresh()
        }} />
        : <p role="alert">Existe um novo envio. Atualize a fila antes de decidir.</p>} />
      : items.length ? <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {items.map(item => <li key={item.revision} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-sm">
            <p className="font-semibold">{DOCUMENT_TYPES[item.document_type]} · {item.revision.slice(0, 8)}</p>
            <time className="text-muted-foreground" dateTime={item.submitted_at}>
              {new Date(item.submitted_at).toLocaleString('pt-MZ', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Maputo' })} · Maputo
            </time>
          </div>
          <Button type="button" variant="outline" onClick={() => { setSelected(item.revision); setMessage('') }}>Abrir pedido</Button>
        </li>)}
      </ul> : <p>Nenhum pedido nesta página.</p>}
  </div>
}
