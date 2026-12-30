import { notFound } from 'next/navigation'
import { legalDocuments } from '@/lib/legal-content'
import { LegalDocument } from '@/components/layout/legal-document'
import type { Metadata } from 'next'

export const dynamicParams = false
export function generateStaticParams() {
    return Object.keys(legalDocuments).filter(slug => !['termos', 'privacidade'].includes(slug)).map(slug => ({ slug }))
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
    const { slug } = await params
    return { title: `${legalDocuments[slug]?.title || 'Informação'} | Clube da Sueca` }
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params
    if (!Object.hasOwn(legalDocuments, slug)) notFound()
    return <LegalDocument slug={slug} />
}
