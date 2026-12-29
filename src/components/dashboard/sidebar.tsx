'use client'

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navItems } from "./nav-items";
import { cn } from "@/lib/utils";
import { ShieldCheck } from "lucide-react";
import Image from 'next/image'
import { useEffect, useEffectEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { BottomNav } from './bottom-nav'

export function DashboardNavigation({ isAdmin, friendPending, userId, initialChatUnread }: {
    isAdmin: boolean
    friendPending: number
    userId: string
    initialChatUnread: number
}) {
    const pathname = usePathname();
    const [chatUnread, setChatUnread] = useState(initialChatUnread)

    const [previousPath, setPreviousPath] = useState(pathname)
    if (previousPath !== pathname) {
        setPreviousPath(pathname)
        if (pathname === '/dashboard/chat') setChatUnread(0)
    }

    const onMessage = useEffectEvent(() => {
        if (pathname !== '/dashboard/chat') setChatUnread(prev => prev + 1)
    })

    useEffect(() => {
        const supabase = createClient()
        const channel = supabase
            .channel(`sidebar-chat-badge-${userId}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'chat_messages',
                filter: `receiver_id=eq.${userId}`,
            }, () => onMessage())
            .subscribe()
        return () => { supabase.removeChannel(channel) }
    }, [userId])

    return <>
        <BottomNav pathname={pathname} chatBadgeCount={chatUnread + friendPending} />
        <aside className="hidden h-full w-64 shrink-0 flex-col border-r border-[#123F33] bg-[#0B1F1A] md:flex">
            <div className="flex h-16 items-center justify-center px-6 border-b border-[#123F33] shrink-0">
                <Link href="/dashboard" className="relative w-full h-8">
                    <Image src="/images/clubedasueca-fundoescuro-ext.png" alt="Clube da Sueca" fill sizes="208px" className="object-contain" />
                </Link>
            </div>
            <nav aria-label="Painel do jogador" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
                {navItems.map((item) => {
                    const isActive = pathname === item.href;
                    const badgeCount = item.name === "Chat" ? (chatUnread + friendPending) : 0
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            className={cn(
                                "group flex items-center rounded-xl px-3 py-2.5 text-sm font-medium transition-all",
                                isActive
                                    ? "bg-white/10 text-accent font-bold border border-white/20 shadow-sm"
                                    : "text-white hover:bg-white/10"
                            )}
                        >
                            <item.icon className={`mr-3 h-5 w-5 flex-shrink-0 ${isActive ? "text-accent" : "text-white"}`} />
                            {item.name}
                            {badgeCount > 0 && (
                                <span className="ml-auto bg-red-500 text-white text-[10px] min-w-[20px] h-5 px-1 rounded-full flex items-center justify-center font-bold">
                                    {badgeCount > 99 ? '99+' : badgeCount}
                                </span>
                            )}
                        </Link>
                    );
                })}

                <Link href="/dashboard/responsible" className="block rounded-xl px-3 py-2.5 text-sm text-white hover:bg-white/10">Participação responsável</Link>
                {isAdmin && (
                    <Link
                        href="/admin"
                        className="mt-4 flex items-center rounded-xl border border-border px-3 py-2.5 text-sm font-medium text-white/80 hover:bg-white/10 hover:text-white"
                    >
                        <ShieldCheck className="mr-3 h-5 w-5 shrink-0 text-primary" aria-hidden />
                        Administração
                    </Link>
                )}
            </nav>
        </aside>
    </>
}
