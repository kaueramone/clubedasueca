import { NextRequest, NextResponse } from 'next/server'
import { processExpiredTurns } from '@/features/game/internal'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
    const secret = process.env.CRON_SECRET
    if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    try {
        const result = await processExpiredTurns()
        const success = result.failed === 0 && !result.capped
        return NextResponse.json({ success, ...result }, { status: success ? 200 : 503 })
    } catch {
        return NextResponse.json({ success: false, error: 'Watchdog indisponível' }, { status: 503 })
    }
}
