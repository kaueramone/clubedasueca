import { createClient } from "@/lib/supabase/server";
import { joinGame } from "./actions";
import { lobbyProblem } from "./lobby-problem";
import { cancelGame } from "@/features/game/actions";
import { CreateGameForm } from "./create-game-form";
import { RandomTable } from "./random-table";
import { LobbyGrid } from "@/features/game/components/lobby-grid";
import { fetchLobby } from "@/features/game/lobby";

export const dynamic = 'force-dynamic';

export default async function LobbyPage() {
    const supabase = await createClient();
    const [{ data: { user } }, lobby] = await Promise.all([supabase.auth.getUser(), fetchLobby(supabase)]);

    return (
        <div className="space-y-6">
            <h1 className="font-serif text-3xl font-bold text-foreground">Mesas de jogo</h1>
            <div className="grid gap-4 xl:grid-cols-2">
                <RandomTable />
                <section aria-labelledby="create-table" className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-5 [&_button]:text-accent-foreground">
                    <h2 id="create-table" className="text-lg font-bold text-foreground">Criar uma mesa</h2>
                    <CreateGameForm />
                </section>
            </div>

            <LobbyGrid
                initialLobby={lobby}
                currentUserId={user?.id}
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
