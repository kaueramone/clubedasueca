import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { hasAdminMfa } from '@/lib/admin-mfa'
import { REVIEW_STATES } from '@/lib/identity-document'
import { ReviewQueue } from './review-queue'

export const dynamic = 'force-dynamic'
const pageSize = 20

export default async function IdentityReviewPage({ searchParams }: {
  searchParams: Promise<{ state?: string; page?: string }>
}) {
  const client = await createClient()
  const { data: { user }, error: authError } = await client.auth.getUser()
  if (authError || !user || user.is_anonymous) redirect('/login')
  if (!await hasAdminMfa(client)) redirect('/dashboard/security')
  const admin = await client.rpc('is_admin')
  if (admin.error || admin.data !== true) redirect('/dashboard')

  const params = await searchParams
  const state = params.state === 'approved' || params.state === 'rejected' ? params.state : 'pending'
  const page = typeof params.page === 'string' && /^[1-9]\d{0,4}$/.test(params.page) ? Number(params.page) : 1
  const offset = (page - 1) * pageSize
  // Keep the queue anonymous until the reviewer opens a specific submission.
  const { data, error } = await client.from('profile_identity_documents')
    .select('user_id,revision,document_type,submitted_at')
    .eq('review_status', state).neq('user_id', user.id)
    .order('submitted_at', { ascending: state === 'pending' }).order('user_id')
    .range(offset, offset + pageSize)
  const items = data?.slice(0, pageSize) ?? []

  return <section className="mx-auto max-w-5xl space-y-6">
    <header className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-widest text-primary">Administração · Contas</p>
      <h1 className="font-serif text-3xl font-bold">Revisão de documentos</h1>
      <p className="text-sm leading-6 text-muted-foreground">A fila exclui os seus próprios pedidos. Abra um documento de cada vez e confira os dados antes de decidir. Nunca partilhe imagens ou ligações.</p>
    </header>
    <nav aria-label="Estado do documento" className="flex flex-wrap gap-2">
      {Object.entries(REVIEW_STATES).map(([key, label]) => <Link key={key} href={`/admin/identity?state=${key}`}
        aria-current={state === key ? 'page' : undefined}
        className={`rounded-lg border px-4 py-2 text-sm font-medium ${state === key ? 'border-accent bg-accent text-accent-foreground' : 'border-border hover:bg-muted'}`}>
        {label}
      </Link>)}
    </nav>
    {error ? <p role="alert">Não foi possível consultar os pedidos. Atualize a página.</p> :
      <ReviewQueue key={state + page} items={items} />}
    {!error && <nav aria-label="Páginas da fila" className="flex items-center gap-6 text-sm">
      {page > 1 && <Link className="underline" href={`/admin/identity?state=${state}&page=${page - 1}`}>Anterior</Link>}
      <span>Página {page}</span>
      {data && data.length > pageSize && <Link className="underline" href={`/admin/identity?state=${state}&page=${page + 1}`}>Seguinte</Link>}
    </nav>}
  </section>
}
