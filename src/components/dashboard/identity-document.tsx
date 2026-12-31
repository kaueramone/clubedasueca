'use client'

import Link from 'next/link'
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { BI_CONSENT_VERSION, DOCUMENT_TYPES, GEMINI_CONSENT_VERSION, REVIEW_REASONS, REVIEW_STATES, type DocumentType, type IdentityRecord } from '@/lib/identity-document'
import { IdentityCamera } from '@/components/dashboard/identity-camera'

// Private signed images must bypass the shared Next image optimizer/cache.
/* eslint-disable @next/next/no-img-element */
function PhotoUpload({ side, file, onChange, passport = false }: { side: 'front' | 'back'; file: File | null; onChange: (file: File | null) => void; passport?: boolean }) {
  const preview = useRef<HTMLImageElement>(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const closeCamera = useCallback(() => setCameraOpen(false), [])
  useEffect(() => {
    const image = preview.current
    if (!file || !image) return
    const url = URL.createObjectURL(file)
    image.src = url
    return () => { image.removeAttribute('src'); URL.revokeObjectURL(url) }
  }, [file])
  const label = passport ? 'Página de identificação' : side === 'front' ? 'Frente' : 'Verso'
  return <div className="min-w-0 rounded-xl border-2 border-accent/50 bg-accent/5 p-4 space-y-3">
    <label htmlFor={`bi-${side}`} className="block font-semibold">{label}</label>
    <Button type="button" className="h-auto w-full whitespace-normal" onClick={() => setCameraOpen(true)}>{file ? 'Fotografar novamente' : 'Abrir câmara'} · {label}</Button>
    <p className="text-xs text-muted-foreground">Fotografe apenas uma amostra de teste ou escolha uma imagem fictícia da galeria.</p>
    <input id={`bi-${side}`} type="file" accept="image/jpeg,image/png,image/webp"
      className="block w-full cursor-pointer text-sm file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-accent file:px-4 file:py-3 file:font-bold file:text-accent-foreground hover:file:bg-accent/80 focus-visible:outline-2 focus-visible:outline-accent"
      onChange={e => onChange(e.target.files?.[0] || null)} />
    {file ? <img ref={preview} alt={`${label} selecionada para guardar`} className="h-40 w-full rounded-lg object-contain bg-black/20" /> : <p className="text-xs text-muted-foreground">Use a câmara ou escolha uma fotografia.</p>}
    {cameraOpen ? <IdentityCamera side={side} passport={passport} onCapture={onChange} onClose={closeCamera} /> : null}
  </div>
}

const endpoint = '/api/profile/identity'
const displayDate = (value: string) => value.split('-').reverse().join('/')
const shortDate = (value: string) => new Date(value).toLocaleDateString('pt-MZ', { timeZone: 'Africa/Maputo' })

function SubmitDocument({ record, reader, reload }: {
  record: IdentityRecord | null
  reader: boolean
  reload: () => Promise<void>
}) {
  const [front, setFront] = useState<File | null>(null)
  const [back, setBack] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [documentType, setDocumentType] = useState<DocumentType>('id')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  function changePhoto(side: 'front' | 'back', file: File | null) {
    if (side === 'front') setFront(file); else setBack(file)
    setMessage(''); setError(''); setConsent(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!front || (documentType !== 'passport' && !back) || !consent || lock.current) return
    const form = new FormData(event.currentTarget)
    lock.current = true; setBusy(true); setError(''); setMessage('A preparar as fotografias…')
    try {
      const { prepareIdentityPhotos } = await import('@/lib/prepare-identity-photos')
      const photos = await prepareIdentityPhotos(front, back)
      if (!active.current) return
      setMessage(reader ? 'A ler os dados com o Gemini…' : 'A enviar para análise…')
      form.set('front', photos[0], 'front.jpg')
      if (photos[1]) form.set('back', photos[1], 'back.jpg')
      form.set('document_type', documentType)
      form.set('consent', reader ? GEMINI_CONSENT_VERSION : BI_CONSENT_VERSION)
      if (record) form.set('revision', record.revision)
      const response = await fetch(endpoint, { method: 'POST', body: form, cache: 'no-store' })
      const data = await response.json()
      if (!response.ok || !data.saved) throw new Error(data.error || 'Não foi possível guardar o documento.')
      if (active.current) {
        setFront(null); setBack(null); setConsent(false)
        setMessage('Documento enviado. Aguarde a análise.')
        await reload()
      }
    } catch (e) {
      if (active.current) { setMessage(''); setError(e instanceof Error ? e.message : 'Não foi possível guardar o documento.') }
    } finally { lock.current = false; if (active.current) setBusy(false) }
  }

  return <form onSubmit={save} autoComplete="off">
    <fieldset disabled={busy} className="min-w-0 space-y-4" onChange={() => { if (consent) setConsent(false) }}>
      <legend className="mb-2 text-base font-semibold">{record ? 'Substituir documento' : 'Enviar documento'}</legend>
      {record && <p className="text-sm">O novo envio substitui o anterior. Para voltar a entrar nas mesas ou adicionar créditos, terá de aguardar nova aprovação.</p>}
      <label className="block text-sm font-semibold">Tipo de documento
        <select value={documentType} className="mt-1 w-full rounded-lg border border-border bg-background p-3" onChange={e => {
          setDocumentType(e.target.value as DocumentType)
          changePhoto('front', null); changePhoto('back', null)
        }}>
          {Object.entries(DOCUMENT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {!reader && <div className="grid gap-4 text-sm sm:grid-cols-2">
        <label className="space-y-1 sm:col-span-2">Nome completo no documento
          <Input name="full_name" required minLength={2} maxLength={200} />
        </label>
        <label className="min-w-0 space-y-1">Número do documento
          <Input name="document_number" required minLength={5} maxLength={40} spellCheck={false} />
        </label>
        <label className="min-w-0 space-y-1">País emissor
          <Input name="country" required pattern="[a-zA-Z]{3}" maxLength={3} className="uppercase" placeholder="MOZ" title="Código de três letras, como MOZ ou PRT" />
          <span className="text-xs text-muted-foreground">Use três letras, como MOZ ou PRT.</span>
        </label>
        <label className="min-w-0 space-y-1">Data de nascimento
          <Input type="date" name="birth_date" required min="1900-01-01" className="min-w-0" />
        </label>
        <label className="min-w-0 space-y-1">Válido até
          <Input type="date" name="expiry_date" required max="2200-01-01" className="min-w-0" />
        </label>
      </div>}
      <p className="text-sm">O documento deve ter fotografia e estar válido. O titular deve ter pelo menos 18 anos. O nome e a data de nascimento devem corresponder aos do perfil.</p>
      <p className="text-sm text-muted-foreground">Enquadre {documentType === 'passport' ? 'a página de identificação' : 'as duas faces do cartão'} por inteiro, com boa luz e sem reflexos. JPG, PNG ou WebP até 20 MB por imagem. A aplicação reduz cada imagem para um máximo de 2 MB.</p>
      <div key={documentType} className={documentType === 'passport' ? '' : 'grid gap-4 sm:grid-cols-2'}>
        <PhotoUpload side="front" passport={documentType === 'passport'} file={front} onChange={file => changePhoto('front', file)} />
        {documentType !== 'passport' && <PhotoUpload side="back" file={back} onChange={file => changePhoto('back', file)} />}
      </div>
    </fieldset>
    <label className="mt-5 flex items-start gap-3 text-sm">
      <input type="checkbox" required disabled={busy} className="mt-1" checked={consent} onChange={e => setConsent(e.target.checked)} />
      <span>Confirmo que usei apenas dados e imagens fictícios. {reader && 'Autorizo o envio das imagens ao Google Gemini para leitura dos campos. '}Autorizo a guarda privada na minha conta e a consulta por administradores para esta avaliação.</span>
    </label>
    <Button type="submit" size="lg" className="mt-4 w-full whitespace-normal sm:w-auto" disabled={busy || !front || (documentType !== 'passport' && !back) || !consent}>
      {busy ? 'A enviar…' : 'Enviar para análise'}
    </Button>
    <p role="status" aria-live="polite" className="mt-2 text-sm">{message}</p>
    {error && <p role="alert" className="mt-2 text-sm text-red-500">{error}</p>}
  </form>
}

function Details({ record, reviewer }: { record: IdentityRecord; reviewer: boolean }) {
  const data = [
    ['Tipo de documento', DOCUMENT_TYPES[record.document_type as DocumentType]], ['País emissor', record.country],
    ['Nome no documento', record.full_name], ['Número do documento', record.document_number],
    ['Nascimento no documento', displayDate(record.birth_date)], ['Válido até', displayDate(record.expiry_date)],
  ]
  return <>
    {reviewer && record.account_match === 'possible' && <p role="alert" className="rounded-lg border border-accent bg-accent/10 p-4 text-sm">
      <strong>Possível segunda conta.</strong> Outro documento aprovado apresenta o mesmo nome e a mesma data de nascimento.
      Pode tratar-se de um homónimo. Verifique o caso manualmente antes de decidir.
    </p>}
    {reviewer && record.account_match === 'inconclusive' && <p role="alert" className="rounded-lg border border-accent bg-accent/10 p-4 text-sm">
      <strong>Pesquisa de outras contas inconclusiva.</strong> Volte a atualizar o pedido ou faça uma verificação manual.
    </p>}
    <div className="rounded-lg bg-muted p-4 text-sm">
      <p role="status" className="font-semibold">{REVIEW_STATES[record.review_status]} · Enviado em {shortDate(record.submitted_at)}</p>
      {record.review_reason && <p>{REVIEW_REASONS[record.review_reason]}{record.reviewed_at && ` · ${shortDate(record.reviewed_at)}`}</p>}
      {record.expired && <p className="font-semibold">Documento expirado. É necessário enviar um documento válido.</p>}
      {!reviewer && <p className="mt-2">{record.credit_error || (record.review_status === 'approved' && !record.expired && 'Documento aprovado para a demonstração.')}</p>}
      <p className="mt-2 text-xs text-muted-foreground">A revisão visual não comprova a autenticidade junto da entidade emissora.</p>
    </div>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {data.map(([label, value]) => <div key={label}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="mt-1 break-words font-semibold">{value}</dd>
      </div>)}
    </dl>
    {!record.front_url && <p role="alert" className="text-sm">Não foi possível abrir as imagens. Atualize o acesso ou contacte o apoio.</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {[record.front_url, record.back_url].map((src, i) => src && <a key={src} href={src} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="text-sm underline">
        <img src={src} alt={i ? 'Verso do documento' : 'Frente do documento'} referrerPolicy="no-referrer" className="mb-2 h-44 w-full rounded-lg bg-black/20 object-contain" />
        {i ? 'Ampliar verso' : 'Ampliar documento'}
      </a>)}
    </div>
  </>
}

export function IdentityDocument({ userId, review }: { userId?: string; review?: (record: IdentityRecord) => ReactNode }) {
  const [details, setDetails] = useState<{ document: IdentityRecord | null; reader?: boolean } | null>(null)
  const [error, setError] = useState('')
  const [mfa, setMfa] = useState(false)
  const [loading, setLoading] = useState(true)
  const request = useRef<AbortController | null>(null)
  const load = useCallback(() => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    return fetch(`${endpoint}${userId ? `?userId=${encodeURIComponent(userId)}` : ''}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const data = await response.json()
        if (controller.signal.aborted) return
        if (!response.ok) {
          setMfa(data.mfa === true)
          setError(data.error || 'Não foi possível consultar o documento.')
        } else setDetails(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Não foi possível consultar o documento. Tente novamente.')
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
  }, [userId])
  useEffect(() => {
    void load()
    return () => { request.current?.abort() }
  }, [load])

  function reload() {
    setLoading(true); setError(''); setDetails(null); setMfa(false)
    return load()
  }

  const record = details?.document
  return <Card className="min-w-0 space-y-5 p-4 sm:p-6">
    <div>
      <h2 className="font-serif text-xl font-bold">Documento de identificação</h2>
      {!userId && <p className="mt-2 text-sm">É necessária aprovação antes de entrar em mesas online ou adicionar créditos de demonstração.</p>}
      <p className="mt-2 rounded-lg border border-accent/50 bg-accent/5 p-3 text-sm font-medium">Ambiente de avaliação. Use apenas dados e imagens fictícios. Não envie documentos reais. Se o seu perfil tiver dados reais, contacte o apoio antes de prosseguir.</p>
    </div>
    {loading && <p role="status">A consultar o documento…</p>}
    {error && <p role="alert" className="text-sm">{error}</p>}
    {mfa && <Link href={userId ? '/dashboard/security' : '/dashboard/limits'} className="block font-semibold underline">Confirmar o segundo fator</Link>}
    {record && <Details record={record} reviewer={!!userId} />}
    {details && !record && <p className="text-sm">Nenhum documento registado.</p>}
    {!loading && !mfa && (record || error) && <Button type="button" variant="outline" className="h-auto whitespace-normal" onClick={reload}>
      {record ? 'Atualizar estado e acesso às imagens' : 'Tentar novamente'}
    </Button>}
    {!userId && details && <SubmitDocument record={details.document} reader={details.reader === true} reload={reload} />}
    {userId && record && review?.(record)}
  </Card>
}
