'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname } from 'next/navigation'
import { useState } from 'react'
import { ArrowLeft, Users, BarChart2, MessageSquare, Image as ImageIcon, FileText, Gift, Award, Bot, ReceiptText, ShieldCheck, Menu, X, LayoutDashboard, ScanSearch, IdCard, CirclePause, Files } from 'lucide-react'

const groups = [
    { title: 'Operação', links: [
        { href: '/admin', label: 'Visão geral', icon: LayoutDashboard },
        { href: '/admin/responsible', label: 'Participação responsável', icon: ShieldCheck },
        { href: '/admin/integrity', label: 'Integridade das mesas', icon: ScanSearch },
        { href: '/admin/interruptions', label: 'Partidas interrompidas', icon: CirclePause },
        { href: '/admin/identity', label: 'Revisão de documentos', icon: IdCard },
        { href: '/admin/reports', label: 'Relatórios de fiscalização', icon: Files },
        { href: '/admin/users', label: 'Utilizadores', icon: Users },
        { href: '/admin/transactions', label: 'Movimentos de teste', icon: ReceiptText },
    ] },
    { title: 'Suporte', links: [
        { href: '/admin/chat', label: 'Chat de apoio', icon: MessageSquare },
        { href: '/admin/robot', label: 'Robô de atendimento', icon: Bot },
    ] },
    { title: 'Comunicação', links: [
        { href: '/admin/crm', label: 'CRM e métricas', icon: BarChart2 },
        { href: '/admin/banners', label: 'Banners', icon: ImageIcon },
        { href: '/admin/cms', label: 'Blog e SEO', icon: FileText },
        { href: '/admin/bonuses', label: 'Bónus e promoções', icon: Gift },
        { href: '/admin/affiliates', label: 'Afiliados', icon: Award },
    ] },
]

export function AdminSidebar() {
    const pathname = usePathname()
    const [open, setOpen] = useState(false)
    return (
        <aside className="border-b border-border bg-card p-4 lg:sticky lg:top-0 lg:h-dvh lg:w-64 lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0">
            <div className="flex items-center justify-between gap-4 lg:px-3">
                <Link href="/admin" onClick={() => setOpen(false)}>
                    <Image src="/images/clubedasueca-fundoescuro-ext.png" alt="Clube da Sueca" width={166} height={42} className="h-10 w-auto" />
                </Link>
                <button type="button" className="flex min-h-11 items-center gap-2 px-2 text-sm lg:hidden" aria-controls="admin-menu" aria-expanded={open} onClick={() => setOpen(!open)}>
                    {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />} Menu
                </button>
            </div>
            <nav id="admin-menu" aria-label="Administração" className={open ? 'block' : 'hidden lg:block'}>
                {groups.map(group => (
                    <div className="mt-6 space-y-1" key={group.title}>
                        <p className="mb-2 px-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{group.title}</p>
                        {group.links.map(({ href, label, icon: Icon }) => (
                            <Link key={href} href={href} prefetch={href === '/admin/integrity' ? false : null} onClick={() => setOpen(false)} aria-current={pathname === href ? 'page' : undefined}
                                className="flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium hover:bg-primary/10 aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary">
                                <Icon size={18} aria-hidden className="shrink-0" /> {label}
                            </Link>
                        ))}
                    </div>
                ))}
                <Link href="/dashboard" className="mt-6 flex items-center gap-2 border-t border-border px-3 pt-5 text-sm text-muted-foreground hover:text-foreground">
                    <ArrowLeft size={17} aria-hidden /> Voltar ao jogo
                </Link>
            </nav>
        </aside>
    )
}
