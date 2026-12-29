import Link from 'next/link'
import DocumentStaticPage from './document-static-page'
import { legalDocuments } from '@/lib/legal-content'
import { institutional } from '@/lib/institutional'

export function LegalDocument({ slug }: { slug: string }) {
    const document = legalDocuments[slug]
    const updated = ['termos', 'jogo-responsavel'].includes(slug) ? '30 de dezembro de 2026' : '12 de Outubro de 2026'
    return <DocumentStaticPage title={document.title} lastUpdated={updated}>
        {slug === 'contactos' && <section className="rounded-xl border border-border p-5">
            <h2 className="text-xl font-bold">Apoio por email</h2>
            <a href={`mailto:${institutional.institutionalEmail}`} className="break-all underline">{institutional.institutionalEmail}</a>
            <p>Podes contactar-nos mesmo sem acesso à conta. Indica o assunto e, se necessário, o identificador da mesa. Não envies documentos de identidade, PIN ou palavras-passe.</p>
        </section>}
        {document.sections.map(section => <section key={section.heading} className="space-y-3">
            <h2 className="text-xl font-bold">{section.heading}</h2>
            {section.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
        </section>)}
        {document.sources && <ul className="space-y-2">{document.sources.map(source => <li key={source.href}><a href={source.href} className="underline">{source.label}</a></li>)}</ul>}
        <nav aria-label="Informação relacionada" className="flex flex-wrap gap-4 border-t border-border pt-5">
            <Link href="/p/contactos" className="underline">Reclamações e Contactos</Link>
            <Link href="/dashboard/support" className="underline">Suporte da conta</Link>
            <Link href="/dashboard/responsible" className="underline">Participação responsável</Link>
        </nav>
    </DocumentStaticPage>
}
