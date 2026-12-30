'use server'

import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { hasAdminMfa } from '@/lib/admin-mfa'
import { revalidatePath } from 'next/cache'

export type PostFields = {
    title: string
    slug: string
    excerpt: string | null
    cover_image: string | null
    content: string
    is_published: boolean
}

export type CmsPost = PostFields & { id: string; views: number }

function publicAuthor(author?: { username: string | null; avatar_url: string | null } | null) {
    if (!author) return null
    return {
        username: typeof author.username === 'string' ? author.username : null,
        avatar_url: typeof author.avatar_url === 'string' ? author.avatar_url : null,
    }
}

export async function getBlogPosts(limit = 10) {
    const supabase = await createClient()
    const { data, error } = await supabase
        .from('blog_posts')
        .select(`
            id, slug, title, excerpt, cover_image, views, created_at, tags, author_id
        `)
        .eq('is_published', true)
        .order('created_at', { ascending: false })
        .limit(limit)

    if (error) return []
    const ids = [...new Set(data.map(post => post.author_id).filter(Boolean))]
    const { data: authors } = ids.length ? await supabase.from('blog_authors').select('id, username, avatar_url').in('id', ids) : { data: [] }
    return data.map(post => ({ ...post, author: publicAuthor(authors?.find(author => author.id === post.author_id)) }))
}

export async function getBlogPostBySlug(slug: string) {
    const supabase = await createClient()
    const { data, error } = await supabase
        .from('blog_posts')
        .select('id,slug,title,excerpt,content,cover_image,views,created_at,tags,author_id')
        .eq('slug', slug)
        .eq('is_published', true)
        .single()

    if (error) return null

    // Increment views async
    if (data) {
        try {
            await createServiceClient().rpc('increment_blog_views', { p_post_id: data.id })
        } catch { }
    }

    const { data: author } = await supabase.from('blog_authors').select('username, avatar_url').eq('id', data.author_id).maybeSingle()
    return { ...data, author: publicAuthor(author) }
}

export async function getSeoSettings(path: string) {
    const supabase = await createClient()
    const { data } = await supabase
        .from('seo_settings')
        .select('*')
        .eq('page_path', path)
        .single()

    return data
}

// ============================================
// ADMIN ACTIONS
// ============================================

async function editor() {
    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    if (error || !user || !await hasAdminMfa(supabase)) return null
    const profile = await supabase.from('profiles').select('role,is_banned').eq('id', user.id).single()
    if (profile.error || profile.data?.role !== 'admin' || profile.data.is_banned) return null
    return { supabase, user }
}

export async function getAllBlogPosts() {
    const session = await editor()
    if (!session) return { error: 'Confirme o acesso à administração.' }
    const { data, error } = await session.supabase.from('blog_posts')
        .select('id,title,slug,excerpt,cover_image,content,is_published,views')
        .order('created_at', { ascending: false })
    if (error) return { error: 'Não foi possível carregar os artigos.' }
    const posts: CmsPost[] = data.map(post => ({
        ...post, is_published: post.is_published === true,
        views: Number.isSafeInteger(post.views) ? post.views : 0,
    }))
    return { posts }
}

export async function saveBlogPost(postId: string | null, input: PostFields) {
    if (postId !== null && (typeof postId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(postId))) {
        return { error: 'Referência de artigo inválida.' }
    }
    if (!input || typeof input.title !== 'string' || !input.title.trim() ||
        typeof input.slug !== 'string' || !input.slug.trim() || /[/?#\\]/.test(input.slug) ||
        typeof input.content !== 'string' || !input.content.trim() ||
        (input.excerpt !== null && typeof input.excerpt !== 'string') ||
        (input.cover_image !== null && typeof input.cover_image !== 'string') ||
        typeof input.is_published !== 'boolean') return { error: 'Verifique os campos do artigo.' }
    const session = await editor()
    if (!session) return { error: 'Confirme o acesso à administração.' }
    const { supabase, user } = session
    // The form cannot overwrite author, timestamps or view counts.
    const { title, slug, excerpt, cover_image, content, is_published } = input
    const postData = { title, slug, excerpt, cover_image, content, is_published }

    let error
    if (postId) {
        const res = await supabase.from('blog_posts').update({ ...postData, updated_at: new Date().toISOString() }).eq('id', postId).select('id').single()
        error = res.error
    } else {
        const res = await supabase.from('blog_posts').insert({ ...postData, author_id: user.id })
        error = res.error
    }

    if (error) return { error: error.message }

    revalidatePath('/admin/cms')
    revalidatePath('/blog')
    if (postData.slug) revalidatePath(`/blog/${postData.slug}`)

    return { success: true }
}
