'use client'

import { useState, useEffect } from 'react'
import type { User as AuthUser } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'
import { User, Camera, Save, Loader2, LogOut, Globe } from 'lucide-react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { IdentityDocument } from '@/components/dashboard/identity-document'

type Profile = {
    username: string
    full_name: string
    birth_date: string
    nationality: string
    avatar_url: string | null
}

export default function ProfilePage() {
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [user, setUser] = useState<Pick<AuthUser, 'id' | 'email'> | null>(null)
    const [profile, setProfile] = useState<Profile>({
        username: '',
        full_name: '',
        birth_date: '',
        nationality: 'PT',
        avatar_url: null
    })
    const [avatarFile, setAvatarFile] = useState<File | null>(null)
    const [previewUrl, setPreviewUrl] = useState<string | null>(null)

    const [supabase] = useState(createClient)
    const router = useRouter()

    useEffect(() => {
        const getProfile = async () => {
            const { data: { user } } = await supabase.auth.getUser()
            if (user) {
                const { data } = await supabase.from('profiles')
                    .select('username,full_name,birth_date,nationality,avatar_url').eq('id', user.id).single()
                if (data) {
                    setUser({ id: user.id, email: user.email })
                    const avatar = typeof data.avatar_url === 'string' ? data.avatar_url : null
                    setProfile({
                        username: typeof data.username === 'string' ? data.username : '',
                        full_name: typeof data.full_name === 'string' ? data.full_name : '',
                        birth_date: typeof data.birth_date === 'string' ? data.birth_date : '',
                        nationality: typeof data.nationality === 'string' && data.nationality ? data.nationality : 'PT',
                        avatar_url: avatar,
                    })
                    setPreviewUrl(avatar)
                }
            }
            setLoading(false)
        }
        getProfile()
    }, [supabase])

    useEffect(() => {
        if (avatarFile && previewUrl?.startsWith('blob:')) return () => URL.revokeObjectURL(previewUrl)
    }, [avatarFile, previewUrl])

    useEffect(() => {
        if (!loading && window.location.hash === '#documento') document.getElementById('documento')?.scrollIntoView()
    }, [loading])

    const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || e.target.files.length === 0) return
        const file = e.target.files[0]
        setAvatarFile(file)
        setPreviewUrl(URL.createObjectURL(file))
    }

    const handleLogout = async () => {
        if (confirm('Tem certeza que deseja sair da sua conta?')) {
            await supabase.auth.signOut()
            router.push('/login')
            router.refresh()
        }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!user || saving) return
        setSaving(true)

        try {
            let avatarUrl = profile.avatar_url

            if (avatarFile) {
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(avatarFile.type) || avatarFile.size > 2 * 1024 * 1024) throw new Error('Escolha uma imagem JPEG, PNG ou WebP até 2 MB.')
                const fileExt = avatarFile.type === 'image/jpeg' ? 'jpg' : avatarFile.type === 'image/png' ? 'png' : 'webp'
                const fileName = `${user.id}/${crypto.randomUUID()}.${fileExt}`
                const filePath = `${fileName}`

                const { error: uploadError } = await supabase.storage
                    .from('avatars')
                    .upload(filePath, avatarFile)

                if (uploadError) throw uploadError

                const { data: { publicUrl } } = supabase.storage
                    .from('avatars')
                    .getPublicUrl(filePath)

                avatarUrl = publicUrl
            }

            const { error } = await supabase.from('profiles').update({
                username: profile.username,
                full_name: profile.full_name,
                nationality: profile.nationality,
                avatar_url: avatarUrl,
                updated_at: new Date().toISOString(),
            }).eq('id', user.id).select('id').single()

            if (error) throw error

            setProfile(current => ({ ...current, avatar_url: avatarUrl }))
            setAvatarFile(null)
            setPreviewUrl(avatarUrl)
            router.refresh()
            alert('Perfil atualizado com sucesso!')
        } catch (error) {
            const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
                ? error.message : 'Tente novamente.'
            alert('Não foi possível atualizar o perfil: ' + message)
        } finally {
            setSaving(false)
        }
    }

    if (loading) return <div className="p-8 flex justify-center"><Loader2 className="animate-spin text-accent" /></div>
    if (!user) return <p role="alert">Não foi possível consultar o perfil. Actualize a página e tente novamente.</p>

    return (
        <div className="max-w-2xl mx-auto space-y-8 pb-10 animate-in fade-in">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                    <h1 className="text-3xl font-serif font-bold text-foreground">A Minha Conta</h1>
                    <p className="text-muted-foreground mt-1">Gira as suas informações pessoais e foto de perfil.</p>
                </div>
                <Button variant="danger" onClick={handleLogout} className="flex items-center gap-2">
                    <LogOut className="h-4 w-4" />
                    Terminar Sessão
                </Button>
            </div>

            <Card className="p-8">
                <form onSubmit={handleSubmit} className="space-y-8">

                    {/* Avatar Section */}
                    <div className="flex flex-col items-center justify-center space-y-4">
                        <div className="relative group cursor-pointer">
                            <div className="w-32 h-32 rounded-full overflow-hidden bg-muted border-4 border-border shadow-lg relative">
                                {previewUrl ? (
                                    <Image src={previewUrl} alt="Avatar" fill unoptimized className="object-cover" />
                                ) : (
                                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                                        <User className="w-12 h-12" />
                                    </div>
                                )}
                            </div>
                            <label className="absolute inset-0 flex items-center justify-center bg-black/60 text-white opacity-0 group-hover:opacity-100 transition-opacity rounded-full cursor-pointer">
                                <Camera className="w-8 h-8" />
                                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} className="hidden" onChange={handleAvatarChange} />
                            </label>
                        </div>
                        <p className="text-sm text-muted-foreground">Clique na foto para alterar</p>
                    </div>

                    <div className="grid gap-6 md:grid-cols-2">
                        <div className="space-y-2">
                            <label className="text-sm font-semibold text-foreground">Nome de Utilizador</label>
                            <Input
                                type="text"
                                required
                                value={profile.username || ''}
                                onChange={e => setProfile({ ...profile, username: e.target.value })}
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-semibold text-foreground">Nome Completo</label>
                            <Input
                                type="text"
                                value={profile.full_name || ''}
                                onChange={e => setProfile({ ...profile, full_name: e.target.value })}
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-semibold text-foreground">Email</label>
                            <Input
                                type="email"
                                disabled
                                value={user?.email || ''}
                                className="bg-muted text-muted-foreground opacity-50 cursor-not-allowed"
                            />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-semibold text-foreground">Data de Nascimento</label>
                            <Input
                                type="date"
                                value={profile.birth_date || ''}
                                disabled title="Para corrigir ou completar a data de nascimento, contacta o apoio."
                            />
                        </div>

                        <div className="space-y-2 md:col-span-2">
                            <label className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <Globe className="h-4 w-4 text-muted-foreground" />
                                Nacionalidade
                            </label>
                            <select
                                value={profile.nationality}
                                onChange={e => setProfile({ ...profile, nationality: e.target.value })}
                                className="flex h-10 w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm text-gray-800 dark:text-gray-200 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <option value="PT" className="text-gray-900 bg-white">Portugal 🇵🇹</option>
                                <option value="BR" className="text-gray-900 bg-white">Brasil 🇧🇷</option>
                                <option value="AO" className="text-gray-900 bg-white">Angola 🇦🇴</option>
                                <option value="MZ" className="text-gray-900 bg-white">Moçambique 🇲🇿</option>
                                <option value="CV" className="text-gray-900 bg-white">Cabo Verde 🇨🇻</option>
                                <option value="ST" className="text-gray-900 bg-white">São Tomé e Príncipe 🇸🇹</option>
                                <option value="GW" className="text-gray-900 bg-white">Guiné-Bissau 🇬🇼</option>
                                <option value="CH" className="text-gray-900 bg-white">Suíça 🇨🇭</option>
                                <option value="FR" className="text-gray-900 bg-white">França 🇫🇷</option>
                                <option value="UK" className="text-gray-900 bg-white">Reino Unido 🇬🇧</option>
                                <option value="LU" className="text-gray-900 bg-white">Luxemburgo 🇱🇺</option>
                                <option value="OTHER" className="text-gray-900 bg-white">Outra</option>
                            </select>
                        </div>
                    </div>

                    <div className="pt-6 border-t border-border">
                        <Button
                            type="submit"
                            disabled={saving}
                            variant="primary"
                            size="lg"
                            className="w-full sm:w-auto"
                        >
                            {saving ? (
                                <>
                                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                                    A guardar...
                                </>
                            ) : (
                                <>
                                    <Save className="mr-2 h-5 w-5" />
                                    Guardar Alterações
                                </>
                            )}
                        </Button>
                    </div>
                </form>
            </Card>
            <section id="documento" aria-label="Validação do documento" className="scroll-mt-24">
                <IdentityDocument key={user.id} />
            </section>
        </div>
    )
}
