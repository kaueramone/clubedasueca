'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

const INTERVAL = 30 * 60 * 1000

export function SessionReminder({ userId }: { userId: string }) {
    const [minutes, setMinutes] = useState(0)
    const [visible, setVisible] = useState(false)
    useEffect(() => {
        const key = `sueca_session_v1:${userId}`
        const now = Date.now()
        let start = now
        let remindedAt = now
        try {
            const saved = JSON.parse(sessionStorage.getItem(key) || 'null')
            if (saved && Number.isFinite(saved.start) && saved.start > 0 && saved.start <= now && Number.isFinite(saved.remindedAt) && saved.remindedAt >= saved.start && saved.remindedAt <= now) {
                start = saved.start
                remindedAt = saved.remindedAt
            }
        } catch { /* Storage may be unavailable; the reminder still works in memory. */ }
        function check() {
            const current = Date.now()
            if (current - remindedAt >= INTERVAL) {
                remindedAt = current
                setMinutes(Math.floor((current - start) / 60000))
                setVisible(true)
            }
            try { sessionStorage.setItem(key, JSON.stringify({ start, remindedAt })) } catch { /* Optional persistence. */ }
        }
        check()
        const timer = window.setInterval(check, 15000)
        document.addEventListener('visibilitychange', check)
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
    }, [userId])

    if (!visible) return null
    return <aside aria-label="Lembrete de participação" className="fixed bottom-24 right-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-xl border border-accent bg-background p-5 text-foreground shadow-xl md:bottom-6">
        <p role="status" className="font-semibold">Esta sessão está aberta há {minutes} minutos.</p>
        <p className="mt-2 text-sm">Considera fazer uma pausa. Actualizar a página não reinicia este lembrete. Uma partida em curso continua com jogadas automáticas se não jogares.</p>
        <div className="mt-4 flex flex-wrap gap-4 text-sm">
            <Link href="/dashboard/responsible" className="font-semibold underline" onClick={() => setVisible(false)}>Gerir uma pausa</Link>
            <button onClick={() => setVisible(false)} className="underline">Entendi</button>
        </div>
    </aside>
}
