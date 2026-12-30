import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, ChevronDown, CirclePlay, ShieldCheck } from 'lucide-react'
import { BetaNotice } from '@/components/beta-notice'
import { GlobalHeader } from '@/components/layout/global-header'
import { GlobalFooter } from '@/components/layout/global-footer'
import { SuecaHand } from '@/components/sueca-hand'
import { createClient } from '@/lib/supabase/server'
import { institutional } from '@/lib/institutional'
import { operationalPolicy } from '@/lib/operational-policy'
import { registrationReferralCode } from '@/lib/registration-consent'

const questions = [
    ['Preciso de uma conta para experimentar?', 'Pode jogar uma partida de demonstração com três jogadores automáticos, sem registo. Basta abrir o jogo no navegador do telemóvel ou do computador, com ligação à internet.'],
    ['Como entro numa mesa com outras pessoas?', 'Crie uma conta, confirme que reside e participa em Moçambique e aceite os termos na página de participação responsável. Consulte o saldo na Carteira e escolha uma mesa com entrada compatível. A adição de créditos de teste depende da elegibilidade da conta e pode exigir verificação de identidade.'],
    ['Há pagamentos ou prémios em dinheiro?', 'Não. Os créditos de teste são gratuitos, não têm valor monetário e não podem ser levantados. A operação com dinheiro real depende de licença e da contratação de um prestador de pagamentos.'],
    ['Como se calcula a taxa simulada?', 'Nas mesas online, quatro entradas de 100 créditos formam um total de 400. A taxa simulada de 20% deixa 320 para a equipa vencedora, ou 160 por jogador. Num empate, cada jogador recebe a sua entrada de volta e a taxa é zero.'],
    ['Posso fazer uma pausa?', 'Sim. Na conta, em Participação responsável, pode bloquear a participação online por 1, 7, 30, 90 ou 365 dias. Não pode encurtar esse período. Continua a ter acesso à conta e ao apoio.'],
]

export default async function Home({ searchParams }: { searchParams: Promise<{ code?: string; error?: string; ref?: string | string[] }> }) {
    const params = await searchParams
    // Supabase can fall back to Site URL for old/unlisted email redirects.
    if (params.code) redirect(`/auth/callback?${new URLSearchParams({ code: params.code })}`)
    if (params.error) redirect('/auth/auth-code-error')
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (user) redirect('/dashboard')
    const { demoCreditsEnabled } = operationalPolicy(process.env.PLATFORM_MODE)
    const refCode = registrationReferralCode(params.ref)
    const signupHref = refCode ? `/register?ref=${refCode}` : '/register'

    return (
        <div className="min-h-screen bg-background font-sans [--font-serif:var(--font-playfair)]">
            <GlobalHeader signupHref={signupHref} />
            <BetaNotice />
            <main>
                <section aria-labelledby="welcome-title" className="overflow-hidden border-b border-border bg-[#0b211b] text-[#fff9e9]">
                    <div className="mx-auto grid max-w-6xl items-center gap-6 px-5 py-10 sm:px-8 sm:py-14 md:grid-cols-[1.15fr_1fr] lg:py-20">
                        <div>
                            <p className="flex items-center gap-3 text-xs font-semibold tracking-[.18em] text-[#eaca73] uppercase">
                                <span className="h-px w-8 bg-current" /> Moçambique · 18+
                            </p>
                            <h1 id="welcome-title" className="mt-5 font-serif text-[clamp(2.35rem,5.3vw,4rem)] leading-[1.12] font-bold tracking-tight text-balance">
                                Sueca online <br /><span className="text-[#eaca73]">em boa companhia</span>
                            </h1>
                            <p className="mt-5 max-w-lg text-base leading-relaxed text-pretty text-[#d3e2dc] sm:text-lg">
                                Quatro jogadores, duas duplas e 40 cartas. Experimente uma partida grátis com bots, sem criar conta.
                            </p>
                            <div className="mt-7 flex flex-wrap gap-3">
                                <Link href="/demo" className="inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 font-bold text-accent-foreground hover:bg-[#eaca73] focus-visible:outline-2 focus-visible:outline-offset-4 sm:w-auto">
                                    <CirclePlay aria-hidden size={21} /> Jogar sem conta
                                </Link>
                                {demoCreditsEnabled && (
                                    <Link href={signupHref} className="inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl border border-white/40 px-5 font-semibold hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 sm:w-auto">
                                        Criar conta grátis <ArrowRight aria-hidden size={18} />
                                    </Link>
                                )}
                            </div>
                            <p className="mt-4 max-w-md text-sm leading-6 text-[#b8cec5]">
                                {demoCreditsEnabled ? 'Com uma conta, pode jogar em dupla nas mesas online com créditos fictícios.' : 'As operações com créditos de teste estão temporariamente suspensas.'}
                            </p>
                        </div>
                        <div className="relative mx-auto w-full max-w-[19rem] md:max-w-none">
                            <div aria-hidden className="absolute inset-0 rounded-full bg-[#287956]/50 blur-3xl" />
                            <SuecaHand className="relative w-full" />
                        </div>
                    </div>
                </section>

                <section aria-labelledby="rules-title" className="border-b border-border bg-card">
                    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
                        <div className="flex flex-wrap items-baseline justify-between gap-3">
                            <h2 id="rules-title" className="font-serif text-3xl font-bold">Como se joga?</h2>
                            <Link href="/p/regulamento" className="flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
                                Ver regulamento <ArrowRight size={16} aria-hidden />
                            </Link>
                        </div>
                        <ol className="mt-7 grid gap-6 sm:grid-cols-3 sm:gap-9">
                            {[
                                ['Jogue em dupla', 'O jogador à sua frente é o seu parceiro. Cada pessoa recebe dez cartas.'],
                                ['Siga o naipe', 'Se tiver uma carta do naipe que abriu a vaza, tem de a jogar. O trunfo mais alto vence.'],
                                ['Some os pontos', 'O Ás vale 11 pontos e o 7 vale 10. Das dez vazas, ganha a dupla que somar mais de 60 pontos.'],
                            ].map(([title, detail], i) => (
                                <li key={title} className="border-l border-accent/50 pl-4">
                                    <h3 className="font-bold"><span className="mr-2 font-serif text-xl text-primary">0{i + 1}</span> {title}</h3>
                                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{detail}</p>
                                </li>
                            ))}
                        </ol>
                    </div>
                </section>

                <section aria-labelledby="faq-title" className="mx-auto grid max-w-6xl gap-8 px-5 py-12 sm:px-8 lg:grid-cols-[1fr_1.6fr] lg:gap-16 lg:py-16">
                    <div>
                        <h2 id="faq-title" className="font-serif text-3xl font-bold">Perguntas frequentes</h2>
                        <p className="mt-4 text-muted-foreground">Tem outra dúvida? <Link href="/p/contactos" className="text-primary underline underline-offset-4">Contacte o apoio</Link></p>
                    </div>
                    <div className="divide-y divide-border border-y border-border">
                        {questions.map(([question, answer]) => (
                            <details key={question} className="group">
                                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-semibold hover:text-primary focus-visible:outline-2">
                                    {question} <ChevronDown aria-hidden className="size-5 shrink-0 text-primary group-open:rotate-180" />
                                </summary>
                                <p className="pb-5 leading-relaxed text-muted-foreground">{answer}</p>
                            </details>
                        ))}
                    </div>
                </section>

                <section className="border-y border-border bg-card" aria-labelledby="trust-title">
                    <div className="mx-auto max-w-6xl px-5 py-10 sm:px-8">
                        <h2 id="trust-title" className="flex items-center gap-3 font-serif text-2xl font-bold"><ShieldCheck aria-hidden className="shrink-0 text-primary" /> Segurança e infraestrutura</h2>
                        <p className="mt-4 max-w-3xl leading-relaxed text-muted-foreground">
                            A licença ainda não foi concedida. {institutional.applicant} é a entidade requerente e futura operadora. A plataforma foi desenvolvida por {institutional.developer}.
                        </p>
                        <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">A plataforma utiliza Supabase para autenticação e dados, prevê alojamento em Vercel e integra Resend para email quando configurado. As credenciais dos fornecedores não constituem certificação do Clube da Sueca.</p>
                        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3 text-sm font-semibold text-primary underline underline-offset-4">
                            <Link href="/p/seguranca">Medidas de segurança e fontes oficiais</Link>
                            <Link href="/p/jogo-responsavel">Jogo responsável</Link>
                            <Link href="/p/termos">Termos da demonstração</Link>
                        </div>
                    </div>
                </section>
                {demoCreditsEnabled && (
                    <section className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 px-5 py-12 sm:px-8">
                        <h2 className="font-serif text-3xl font-bold">Quer jogar com outras pessoas?</h2>
                        <Link href={signupHref} className="inline-flex min-h-12 items-center gap-3 rounded-xl bg-accent px-6 font-bold text-accent-foreground hover:bg-[#eaca73]">
                            Criar conta grátis <ArrowRight aria-hidden size={18} />
                        </Link>
                    </section>
                )}
            </main>
            <GlobalFooter />
        </div>
    )
}
