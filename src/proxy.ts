import { NextResponse, type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'
import { isAllowedHost } from '@/lib/allowed-host'

export async function proxy(request: NextRequest) {
    const host = request.headers.get('host') || ''

    // Rotas internas isentas do bloqueio de host
    if (
        request.nextUrl.pathname === '/api/games/tick' ||
        request.nextUrl.pathname === '/api/community/respond'
    ) {
        return NextResponse.next()
    }

    if (process.env.NODE_ENV === 'production' && !isAllowedHost(host, [process.env.VERCEL_URL || '', process.env.VERCEL_PROJECT_PRODUCTION_URL || ''])) {
        return new NextResponse('Not Found', { status: 404 })
    }

    return await updateSession(request)
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon.ico|cards/|audio/|images/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|ogg|mp3)$).*)',
    ],
}
