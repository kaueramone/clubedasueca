import sharp from 'sharp'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { hasAdminMfa } from '@/lib/admin-mfa'
import { isAllowedHost } from '@/lib/allowed-host'
import {
  BI_CONSENT_VERSION, BI_MAX_BYTES, DOCUMENT_TYPES, GEMINI_CONSENT_VERSION, REVIEW_REASONS,
  identityNamesMatch, isCalendarDate, mozambiqueToday, normalizedIdentityName, validateIdentityFields, type IdentityRecord,
} from '@/lib/identity-document'
import { extractIdentityDocument, identityReaderEnabled } from '@/lib/extract-identity-document'

export const runtime = 'nodejs'
export const maxDuration = 60
const bucket = 'identity-documents'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff' } })
}

function sameOrigin(request: Request) {
  // Next can use the internal listener in request.url. Match the browser's
  // authority against the same configured hosts used by the application proxy.
  const url = new URL(request.url)
  const host = (request.headers.get('host') ?? url.host).toLowerCase()
  if (!isAllowedHost(host, [process.env.VERCEL_URL || '', process.env.VERCEL_PROJECT_PRODUCTION_URL || ''])) return false
  return request.headers.get('origin') === `${url.protocol}//${host}`
}

async function authenticate() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user || user.is_anonymous) return json({ error: 'Inicie sessão para continuar.' }, 401)
  if (!await hasAdminMfa(client)) return json({ mfa: true, error: 'Confirme o segundo fator para aceder aos documentos.' }, 403)
  const { data: profile } = await client.from('profiles').select('role,is_banned,full_name,birth_date').eq('id', user.id).single()
  if (!profile || profile.is_banned !== false) return json({ error: 'Conta indisponível.' }, 403)
  return { client, user, profile }
}

// Bound the actual body before parsing, including requests without Content-Length.
async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader()
  if (!reader) throw Error()
  const parts: Uint8Array<ArrayBuffer>[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > limit) { await reader.cancel(); return null }
    parts.push(new Uint8Array(value))
  }
  return new Response(new Blob(parts), { headers: { 'Content-Type': request.headers.get('content-type') || '' } })
}

function pathsFor(record: Record<string, unknown>, userId: string) {
  if (record.user_id !== userId || !uuid.test(String(record.revision))) throw Error()
  const prefix = `${userId}/${record.revision}/`
  const paths = [prefix + 'front.jpg']
  if (record.front_path !== paths[0]) throw Error()
  if (record.back_path !== null || record.document_type !== 'passport') {
    paths.push(prefix + 'back.jpg')
    if (record.back_path !== paths[1]) throw Error()
  }
  return paths
}

async function present(record: Record<string, unknown> | null, userId: string) {
  if (!record) return null
  const paths = pathsFor(record, userId)
  const storage = createServiceClient().storage.from(bucket)
  // Keep the revision available for replacement even if a private object was lost.
  const responses = await Promise.all(paths.map(path => storage.createSignedUrl(path, 120)))
  const complete = responses.every(result => !result.error && result.data?.signedUrl)
  return {
    full_name: record.full_name, document_number: record.document_number,
    birth_date: record.birth_date, expiry_date: record.expiry_date,
    country: record.country, document_type: record.document_type, photo_present: record.photo_present,
    review_status: record.review_status, reviewed_at: record.reviewed_at, review_reason: record.review_reason,
    authenticity_verified: false, revision: record.revision, submitted_at: record.submitted_at,
    expired: String(record.expiry_date) < mozambiqueToday(),
    front_url: complete ? responses[0].data!.signedUrl : null,
    back_url: complete ? responses[1]?.data?.signedUrl || null : null,
  }
}

// Advisory only. Different document types may belong to one person and a
// name/date match alone cannot distinguish that case from a namesake.
async function accountMatch(client: Awaited<ReturnType<typeof createClient>>, userId: string, name: unknown, birth: unknown):
  Promise<NonNullable<IdentityRecord['account_match']>> {
  if (typeof name !== 'string' || !isCalendarDate(birth)) return 'inconclusive'
  const normalized = normalizedIdentityName(name)
  if (!normalized.includes(' ')) return 'inconclusive'
  try {
    const { data, count, error } = await client.from('profile_identity_documents')
      .select('full_name', { count: 'exact' })
      .eq('review_status', 'approved').eq('birth_date', birth).neq('user_id', userId)
      .order('user_id').limit(100)
    if (error || !data) return 'inconclusive'
    const names = data.map(row => typeof row.full_name === 'string' ? normalizedIdentityName(row.full_name) : '')
    if (names.includes(normalized)) return 'possible'
    // Detect both our own cap and installations with a smaller PostgREST cap.
    if (count !== data.length || names.some(value => !value.includes(' '))) return 'inconclusive'
    return 'none'
  } catch { return 'inconclusive' }
}

export async function GET(request: Request) {
  try {
    const auth = await authenticate()
    if (auth instanceof Response) return auth
    const url = new URL(request.url)
    const userId = url.searchParams.get('userId') ?? auth.user.id
    if (!uuid.test(userId)) return json({ error: 'Utilizador inválido.' }, 400)
    if (userId !== auth.user.id && auth.profile.role !== 'admin') return json({ error: 'Sem permissão.' }, 403)
    const { data, error } = await auth.client.from('profile_identity_documents')
      .select('user_id,revision,document_type,country,full_name,document_number,birth_date,expiry_date,submitted_at,review_status,review_reason,reviewed_at,photo_present,front_path,back_path')
      .eq('user_id', userId).maybeSingle()
    if (error) return json({ error: 'Não foi possível consultar o documento.' }, 503)
    const document = await present(data, userId)
    if (userId !== auth.user.id) {
      if (!document) return json({ document: null })
      const account_match = await accountMatch(auth.client, userId, document.full_name, document.birth_date)
      return json({ document: { ...document, account_match } })
    }
    const reader = identityReaderEnabled()
    if (!document) return json({ document, reader })
    const status = await auth.client.rpc('identity_credit_status')
    const credit_error = status.error || (status.data !== null && typeof status.data !== 'string')
      ? 'Não foi possível conferir a validação. Tente novamente.' : status.data
    return json({ document: { ...document, credit_error }, reader })
  } catch { return json({ error: 'Não foi possível consultar o documento. Tente novamente.' }, 503) }
}

async function preparePhoto(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || file.type !== 'image/jpeg' || file.size < 100 || file.size > BI_MAX_BYTES) throw Error()
  const bytes = Buffer.from(await file.arrayBuffer())
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) throw Error()
  const input = sharp(bytes, { limitInputPixels: 2200 * 2200, failOn: 'warning' })
  const info = await input.metadata()
  if (info.format !== 'jpeg' || Math.min(info.width, info.height) < 200 || Math.max(info.width, info.height) > 2200) throw Error()
  // Decode the entire image. Re-encoding without metadata removes EXIF and GPS.
  const photo = await input.rotate().jpeg({ quality: 88 }).toBuffer()
  if (photo.byteLength > BI_MAX_BYTES) throw Error()
  return photo
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Origem inválida.' }, 403)
  const tooLarge = () => json({ error: 'Fotografias demasiado grandes.' }, 413)
  if (Number(request.headers.get('content-length')) > 4_300_000) return tooLarge()
  try {
    const auth = await authenticate()
    if (auth instanceof Response) return auth
    let form: FormData
    try {
      const body = await boundedBody(request, 4_300_000)
      if (!body) return tooLarge()
      form = await body.formData()
    } catch { return json({ error: 'Envio inválido.' }, 400) }
    const reader = identityReaderEnabled()
    const consent = reader ? GEMINI_CONSENT_VERSION : BI_CONSENT_VERSION
    if (form.get('consent') !== consent) return json({ error: 'Atualize a página e confirme a autorização para guardar o documento.' }, 400)
    const documentType = String(form.get('document_type') || '')
    if (!Object.hasOwn(DOCUMENT_TYPES, documentType)) return json({ error: 'Tipo de documento inválido.' }, 400)
    if (form.getAll('front').length !== 1 || form.getAll('back').length !== (documentType === 'passport' ? 0 : 1)) {
      return json({ error: 'Envie apenas as imagens necessárias para o documento escolhido.' }, 400)
    }
    const service = createServiceClient()
    const storage = service.storage.from(bucket)
    const { data: previous, error: previousError } = await service.from('profile_identity_documents')
      .select('user_id,revision,document_type,front_path,back_path').eq('user_id', auth.user.id).maybeSingle()
    if (previousError) return json({ error: 'Não foi possível guardar o documento.' }, 503)
    if ((form.get('revision') || null) !== (previous?.revision || null)) return json({ error: 'O documento mudou. Atualize a página.' }, 409)
    const oldPaths = previous ? pathsFor(previous, auth.user.id) : []
    const { data: claimed, error: limitError } = await service.rpc('claim_identity_extraction', { p_user_id: auth.user.id })
    if (limitError) return json({ error: 'Serviço temporariamente indisponível.' }, 503)
    if (claimed !== true) return json({ error: 'Limite de envios atingido. Aguarde 10 minutos antes de tentar novamente.' }, 429)
    const photos: Buffer[] = []
    try {
      photos.push(await preparePhoto(form.get('front')))
      if (documentType !== 'passport') photos.push(await preparePhoto(form.get('back')))
    } catch { return json({ error: 'Use imagens JPEG legíveis entre 200 e 2200 píxeis por lado, até 2 MB cada.' }, 400) }
    if (photos[1] && photos[0].equals(photos[1])) return json({ error: 'A frente e o verso devem ser fotografias diferentes.' }, 400)
    let fields
    try {
      fields = reader ? await extractIdentityDocument(photos) : validateIdentityFields({
        document_type: documentType, country: String(form.get('country') || '').trim().toUpperCase(),
        full_name: form.get('full_name'), document_number: form.get('document_number'),
        birth_date: form.get('birth_date'), expiry_date: form.get('expiry_date'),
      }, mozambiqueToday(), 'manual')
      if (fields.document_type !== documentType) throw new Error('O documento lido não corresponde ao tipo escolhido.')
      if (!identityNamesMatch(fields.full_name, auth.profile.full_name || '')) throw new Error('O nome no documento deve corresponder ao nome completo do perfil.')
      if (fields.birth_date !== auth.profile.birth_date) throw new Error('A data de nascimento deve corresponder à do perfil. Contacte o apoio se precisar de a corrigir.')
    } catch (error) { return json({ error: error instanceof Error ? error.message : 'Confira os dados do documento.' }, 422) }

    const revision = crypto.randomUUID()
    const paths = ['front', 'back'].slice(0, photos.length).map(side => `${auth.user.id}/${revision}/${side}.jpg`)
    for (let i = 0; i < paths.length; i++) {
      const { error } = await storage.upload(paths[i], photos[i], { contentType: 'image/jpeg', upsert: false, cacheControl: '0' })
      if (error) {
        if (i) await storage.remove(paths.slice(0, i))
        return json({ error: 'Não foi possível guardar as fotografias. Tente novamente.' }, 503)
      }
    }
    const row = {
      ...fields, source: reader ? 'gemini_server_extraction' : 'manual_submission',
      user_id: auth.user.id, revision, front_path: paths[0], back_path: paths[1] || null,
      consent_version: consent, submitted_at: new Date().toISOString(), authenticity_verified: false, photo_present: false,
    }
    // Compare and swap. If the connection dropped after commit the new files
    // may already be live. Only delete them on a definite rejection.
    const write = previous
      ? service.from('profile_identity_documents').update(row).eq('user_id', auth.user.id).eq('revision', previous.revision)
      : service.from('profile_identity_documents').insert(row)
    const { data, error, status } = await write.select('revision').maybeSingle()
    if (error || !data) {
      const conflict = error?.code === '23505' || !error
      if (conflict || (status >= 400 && status < 500 && status !== 408)) await storage.remove(paths)
      return json({ error: 'Não foi possível confirmar o envio. Atualize a página antes de tentar novamente.' }, conflict ? 409 : 503)
    }
    if (oldPaths.length) await storage.remove(oldPaths)
    return json({ saved: true, review_status: 'pending' })
  } catch { return json({ error: 'Não foi possível confirmar o envio. Atualize a página antes de tentar novamente.' }, 503) }
}

export async function PATCH(request: Request) {
  if (!sameOrigin(request)) return json({ error: 'Origem inválida.' }, 403)
  try {
    const auth = await authenticate()
    if (auth instanceof Response) return auth
    if (auth.profile.role !== 'admin') return json({ error: 'Sem permissão.' }, 403)
    const input = await (await boundedBody(request, 1024))?.json().catch(() => null)
    if (!input || typeof input.userId !== 'string' || !uuid.test(input.userId)
      || typeof input.revision !== 'string' || !uuid.test(input.revision)
      || typeof input.reason !== 'string' || !Object.hasOwn(REVIEW_REASONS, input.reason)) {
      return json({ error: 'Decisão inválida.' }, 400)
    }
    if (input.userId === auth.user.id) return json({ error: 'A revisão exige outro administrador.' }, 403)
    const { error } = await auth.client.rpc('review_identity_document', {
      p_user_id: input.userId, p_revision: input.revision, p_reason: input.reason,
    })
    if (!error) return json({ reviewed: true })
    const messages: Record<string, string> = {
      P7121: 'O pedido mudou. Volte a abrir o documento.',
      P7122: 'Confira o perfil, a idade, os dados e a validade do documento.',
      P7123: 'Os anexos estão indisponíveis.',
      P7124: 'Documento já associado a outra conta. Encaminhe para análise.',
    }
    if (error.code === '42501') return json({ error: 'Confirme a permissão de revisão e o segundo fator.' }, 403)
    if (Object.hasOwn(messages, error.code)) return json({ error: messages[error.code] }, 409)
    return json({ error: 'Não foi possível confirmar a decisão. Atualize a fila.' }, 503)
  } catch { return json({ error: 'Não foi possível confirmar a decisão. Atualize a fila.' }, 503) }
}
