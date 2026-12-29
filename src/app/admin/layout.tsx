import { AdminSidebar } from "@/components/admin/admin-sidebar"
import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"
import { hasAdminMfa } from '@/lib/admin-mfa'

export default async function AdminLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    const { data: profile } = await supabase
        .from('profiles')
        .select('role, is_banned')
        .eq('id', user.id)
        .single()

    if (!profile || profile.role !== 'admin' || profile.is_banned) {
        redirect('/dashboard')
    }

    if (!await hasAdminMfa(supabase)) redirect('/dashboard/security')

    return (
        <div className="flex min-h-screen flex-col bg-background text-foreground lg:flex-row">
            <AdminSidebar />
            <main className="min-w-0 flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
                {children}
            </main>
        </div>
    )
}
