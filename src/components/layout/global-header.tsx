import Link from "next/link";
import Image from "next/image";

export function GlobalHeader({
    isLoggedIn = false,
    hideSignup = false,
    signupHref = "/register"
}: {
    isLoggedIn?: boolean;
    hideSignup?: boolean;
    signupHref?: string;
}) {
    return (
        <header className="sticky top-0 z-50 w-full border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <div className="container mx-auto px-4 h-16 flex items-center justify-between">
                <Link href="/" className="relative w-40 h-10">
                    <Image src="/images/clubedasueca-fundoclaro-ext.png" alt="Clube da Sueca" fill className="object-contain dark:hidden" priority />
                    <Image src="/images/clubedasueca-fundoescuro-ext.png" alt="Clube da Sueca" fill className="object-contain hidden dark:block" priority />
                </Link>
                <nav aria-label="Navegação principal" className="flex items-center gap-4">
                    {isLoggedIn ? (
                        <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-md bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground focus-visible:outline focus-visible:outline-2">
                                <span className="h-6 w-6 rounded-full bg-accent text-accent-foreground flex items-center justify-center text-xs font-bold">EU</span>
                                A Minha Conta
                        </Link>
                    ) : (
                        <>
                            <Link href="/login" className="hidden sm:block text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
                                Entrar
                            </Link>
                            {!hideSignup && (
                                <Link href={signupHref} className="hidden sm:inline-flex rounded-md bg-accent px-3 py-2 text-sm font-semibold text-accent-foreground focus-visible:outline focus-visible:outline-2">
                                        Criar Conta
                                </Link>
                            )}
                            <Link href="/login" className="sm:hidden inline-flex items-center rounded-xl bg-accent text-accent-foreground font-bold text-xs h-8 px-4 shadow-lg focus-visible:outline focus-visible:outline-2">
                                    Entrar
                            </Link>
                        </>
                    )}
                </nav>
            </div>
        </header>
    );
}
