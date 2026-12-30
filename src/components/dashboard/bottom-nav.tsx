'use client'

import Link from "next/link";
import { navItems } from "./nav-items";

export function BottomNav({ pathname, chatBadgeCount }: { pathname: string; chatBadgeCount: number }) {
    if (pathname.includes('/play/') || pathname.includes('/training')) {
        return null;
    }

    return (
        <nav aria-label="Painel do jogador" className="fixed inset-x-0 bottom-0 z-50 flex w-full border-t border-[#123F33] bg-[#0B1F1A] shadow-[0_-5px_15px_-5px_rgba(0,0,0,0.3)] backdrop-blur-lg md:hidden pb-safe">
            <div className="flex w-full justify-around py-2">
                {navItems.map((item) => {
                    const isActive = pathname === item.href;
                    const badgeCount = item.name === "Chat" ? chatBadgeCount : 0
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-current={isActive ? 'page' : undefined}
                            className={`flex flex-col items-center justify-center space-y-1 transition-colors relative ${isActive ? "text-accent font-bold" : "text-white hover:text-white"}`}
                        >
                            <div className="relative">
                                <item.icon className="h-6 w-6" />
                                {badgeCount > 0 && (
                                    <span className="absolute -top-1 -right-2 bg-red-500 text-white text-[9px] min-w-[16px] h-4 px-0.5 rounded-full flex items-center justify-center font-bold">
                                        {badgeCount > 9 ? '9+' : badgeCount}
                                    </span>
                                )}
                            </div>
                            <span className="text-[10px] font-medium">{item.name}</span>
                        </Link>
                    );
                })}
            </div>
        </nav>
    );
}
