import { createClient } from "@/lib/supabase/server";
import { joinGame } from "./actions";
import { lobbyProblem } from "./lobby-problem";
import { cancelGame } from "@/features/game/actions";
import { CreateGameForm } from "./create-game-form";
import { RandomTable } from "./random-table";
import { LobbyGrid } from "@/features/game/components/lobby-grid";
import { fetchLobby } from "@/features/game/lobby";
import Link from "next/link";

export const dynamic = 'force-dynamic';

export default async function LobbyPage() {
    const supabase = await createClient();
    const [{ data: { user } }, lobby, access] = await Promise.all([
        supabase.auth.getUser(), fetchLobby(supabase), supabase.rpc('identity_credit_status'),
    ]);
    const canJoin = !!user && access.status === 200 && access.error === null && access.data === null;

    return (
        <div className="space-y-6">
            <h1 className="font-serif text-3xl font-bold text-foreground">Mesas de jogo</h1>
            {canJoin ? <div className="grid gap-4 xl:grid-cols-2">
                <RandomTable />
                <section aria-labelledby="create-table" className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-5 [&_button]:text-accent-foreground">
                    <h2 id="create-table" className="text-lg font-bold text-foreground">Criar uma mesa</h2>
                    <CreateGameForm />
                </section>
            </div> : <section id="acesso" className="space-y-3 rounded-2xl border border-border bg-card p-5" aria-labelledby="access-heading">
                <h2 id="access-heading" className="text-lg font-bold">Antes de entrar numa mesa</h2>
                <p role="status">{access.error || access.status !== 200
                    ? 'Não foi possível confirmar o acesso. Volte a tentar em breve.'
                    : 'Para criar ou entrar numa mesa, confirme o segundo fator e aguarde a aprovação do documento no Perfil.'}</p>
                <div className="flex flex-wrap gap-4 font-medium underline">
                    <Link href="/dashboard/limits">Segurança e limites</Link>
                    <Link href="/dashboard/profile#documento">Ver documento</Link>
                    <Link href="/dashboard/history">Consultar as minhas partidas</Link>
                </div>
            </section>}

            <LobbyGrid
                initialLobby={lobby}
                currentUserId={user?.id}
                canJoin={canJoin}
                onJoinGame={async (formData: FormData) => {
                    "use server"
                    const gId = formData.get('gameId') as string
                    const result = await joinGame(gId, formData)
                    return lobbyProblem('join', result.error)
                }}
                onCancelGame={async (formData: FormData) => {
                    "use server"
                    const gId = formData.get('gameId') as string
                    const result = await cancelGame(gId)
                    return lobbyProblem('cancel', result.error)
                }}
            />
        </div>
    );
}
