'use client'

import { GameTable } from '@/features/game/game-table'
import { createClient } from '@/lib/supabase/client'
import { useEffect, useState, type ComponentProps } from 'react'

type TrainingUser = NonNullable<ComponentProps<typeof GameTable>['currentUser']>

export default function TrainingPage() {
    const [user, setUser] = useState<TrainingUser>({ id: 'human', profiles: { username: 'Você', avatar_url: null } })
    const [supabase] = useState(createClient)

    useEffect(() => {
        const fetchUser = async () => {
            const { data: { user: authUser } } = await supabase.auth.getUser()
            if (authUser) {
                const { data: profile } = await supabase.from('profiles').select('username,avatar_url').eq('id', authUser.id).single()
                const avatar = profile?.avatar_url || authUser.user_metadata?.avatar_url
                setUser({
                    id: authUser.id,
                    profiles: {
                        username: typeof profile?.username === 'string' && profile.username || 'Você',
                        avatar_url: typeof avatar === 'string' ? avatar : null,
                    },
                })
            }
        }
        fetchUser()
    }, [supabase])

    return (
        <div className="fixed inset-0 z-50 h-dvh overflow-hidden bg-ios-gray6">
            <GameTable
                isTraining={true}
                currentUser={user}
            />
        </div>
    )
}
