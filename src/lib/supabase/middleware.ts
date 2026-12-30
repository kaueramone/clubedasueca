import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function updateSession(request: NextRequest) {
    let response = NextResponse.next({
        request: {
            headers: request.headers,
        },
    })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
                    cookiesToSet.forEach(({ name, value }) =>
                        request.cookies.set(name, value)
                    )
                    response = NextResponse.next({
                        request: {
                            headers: request.headers,
                        },
                    })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        response.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    const { data: { user } } = await supabase.auth.getUser()
    // Redirect before streaming any dashboard or administration markup.
    if (!user && /^\/(?:admin|dashboard)(?:\/|$)/.test(request.nextUrl.pathname)) {
        const login = request.nextUrl.clone()
        login.pathname = '/login'
        login.search = ''
        const redirect = NextResponse.redirect(login)
        redirect.headers.set('Cache-Control', 'private, no-store')
        for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie)
        return redirect
    }

    return response
}
