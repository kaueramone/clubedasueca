import Image from 'next/image'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, ArrowDown, ChevronDown, CirclePlay, ShieldCheck } from 'lucide-react'
import { GlobalFooter } from '@/components/layout/global-footer'
import { ClubPhoto } from '@/components/club/club-photo'
import { TrickLesson } from '@/components/club/trick-lesson'
import { CardArt } from '@/features/game/components/card-art'
import { createClient } from '@/lib/supabase/server'
import { institutional } from '@/lib/institutional'
import { operationalPolicy } from '@/lib/operational-policy'
import { registrationReferralCode } from '@/lib/registration-consent'
import styles from './clube.module.css'

const questions = [
    ['Posso experimentar sem criar conta?', 'Sim. Escolhe “Jogar sem conta” para fazer dupla com um jogador automático contra dois adversários automáticos. Podes treinar no telemóvel ou no computador. Não gastas créditos.'],
    ['O que preciso para jogar online?', 'Confirma que tens pelo menos 18 anos, resides e jogas em Moçambique. Em Segurança e limites, activa o segundo factor. No Perfil, apresenta um documento com foto para verificação de identidade. Aguarda a aprovação antes de criar ou entrar numa mesa e de adicionar créditos. Na avaliação, usa apenas dados e imagens fictícios.'],
    ['Como convido alguém para uma mesa?', 'Depois de obteres aprovação, adiciona a pessoa aos teus amigos, cria uma mesa e envia o convite. Quem aceita o convite também precisa de ter o documento aprovado e o segundo factor confirmado.'],
    ['Posso participar a partir de Portugal?', 'O clube partilha a tradição da Sueca com Portugal, mas as mesas online desta demonstração destinam-se a maiores de 18 anos que residam e joguem em Moçambique.'],
    ['Há pagamentos ou prémios em dinheiro?', 'Não. Os créditos de teste são gratuitos, não têm valor monetário e não podem ser levantados. Não envies fotos do BI, códigos do autenticador ou dados de pagamento pelo chat ou por email.'],
    ['Como se calcula a taxa simulada?', 'Quatro entradas de 100 créditos formam um total de 400. A taxa simulada de 20% deixa 320 para a dupla vencedora, ou 160 por jogador. Num empate, cada jogador recupera a entrada e a taxa é zero.'],
    ['O que acontece se a rede falhar?', 'Volta ao painel e abre a partida em curso. O relógio continua a contar. Se os 30 segundos terminarem, o servidor joga por ti uma carta permitida com o menor valor em pontos.'],
    ['Posso limitar o tempo à mesa?', 'Em Segurança e limites, define os minutos à mesa, as entradas e as perdas para as últimas 24 horas. Ao atingir um limite, podes terminar a partida em curso, mas não entrar noutra.'],
    ['Como faço uma pausa?', 'Na conta, abre Participação responsável e escolhe 1, 7, 30, 90 ou 365 dias. Não podes encurtar o prazo. Continuas a poder consultar a conta e contactar o apoio.'],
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
        <div className={styles.page}>
            <header className={styles.mast}>
                <div className={styles.wrap}>
                    <Link href="/" className={styles.logo}><Image unoptimized src="/images/clubedasueca-fundoescuro-ext.png" width={156} height={56} alt="Clube da Sueca" /></Link>
                    <nav aria-label="Nesta página">
                        <a href="#como-jogar">Como jogar</a><a href="#clube">O clube</a><a href="#duvidas">Perguntas frequentes</a>
                    </nav>
                    <div className={styles.account}>
                        <Link href="/login">Entrar</Link>
                        {demoCreditsEnabled && <Link className={styles.join} href={signupHref}>Criar conta</Link>}
                    </div>
                </div>
            </header>
            <main>
                <section aria-labelledby="welcome-title" className={styles.hero}>
                    <div className={styles.scene}><ClubPhoto /></div>
                    <div className={styles.wrap}>
                        <div className={styles.intro}>
                            <p className={styles.kicker}><span aria-hidden>♦</span> Sueca online em Moçambique</p>
                            <h1 id="welcome-title">A Sueca que<br /><em>nos junta.</em></h1>
                            <p className={styles.lead}>Da varanda em Maputo à esplanada em Lisboa, há sempre tempo para mais uma vaza.</p>
                            <div className={styles.actions}>
                                <Link href="/demo" className={styles.gold}><CirclePlay size={21} aria-hidden /> Jogar sem conta</Link>
                                {demoCreditsEnabled && <Link href={signupHref} className={styles.outline}>Criar conta grátis <ArrowRight size={17} aria-hidden /></Link>}
                            </div>
                            <p className={styles.training}>Treina com três jogadores automáticos, sem registo.</p>
                            {!demoCreditsEnabled && <p>As operações com créditos de teste estão temporariamente suspensas.</p>}
                        </div>
                        <a className={styles.hand} href="#como-jogar" aria-label="Aprender a jogar Sueca">
                            {['clubs-K', 'hearts-7', 'spades-A'].map(card =>
                                <span key={card}><CardArt card={card} /></span>
                            )}
                        </a>
                    </div>
                </section>
                <aside className={styles.beta} aria-label="Aviso de fase de demonstração">
                    <div className={styles.wrap}>
                        <b>18+</b>
                        <p><strong>Demonstração gratuita.</strong> Créditos fictícios, sem dinheiro real nem levantamentos. Mesas online para maiores de 18 anos em Moçambique.</p>
                    </div>
                </aside>

                <section id="como-jogar" aria-labelledby="rules-title" className={styles.lesson}>
                    <div className={styles.wrap}>
                        <div>
                            <p className={styles.kicker}>À mesa</p>
                            <h2 id="rules-title">Como se joga?</h2>
                            <ol className={styles.rules}>
                                <li><h3>Encontra a tua dupla</h3><p>São quatro jogadores. Quem está à tua frente joga contigo. Cada pessoa recebe dez cartas.</p></li>
                                <li><h3>Segue o naipe</h3><p>Uma carta de cada jogador faz uma vaza. Segue o primeiro naipe se o tiveres. Se não tiveres, podes cortar com trunfo ou jogar outra carta.</p></li>
                                <li><h3>Conta os pontos</h3><p>O ás vale 11 pontos e o sete, a manilha, vale 10. Das dez vazas, a dupla que somar mais de 60 pontos ganha. Aos 60–60, há empate.</p></li>
                            </ol>
                            <Link href="/p/regulamento" className={styles.more}>Ver o regulamento completo <ArrowRight size={17} aria-hidden /></Link>
                        </div>
                        <TrickLesson />
                    </div>
                </section>

                <section id="clube" className={styles.story} aria-labelledby="club-title">
                    <div className={styles.wrap}>
                        <figure>
                            <div className={styles.terrace}><ClubPhoto story /></div>
                            <figcaption>Moçambique <span aria-hidden>♦</span> Portugal</figcaption>
                        </figure>
                        <div>
                            <p className={styles.kicker}>O clube</p>
                            <h2 id="club-title">Quem corta<br /> <em>o baralho?</em></h2>
                            <p>Na varanda, já há café e uma taça de castanhas de caju. Falta a quarta pessoa. Mal chega, puxa uma cadeira e estende a mão para cortar o baralho.</p>
                            <p>Entre a capulana de Moçambique e os azulejos de Portugal, há coisas que se entendem sem uma palavra. Como guardar um trunfo para salvar a vaza de quem joga contigo.</p>
                            <p>É esse encontro que queremos trazer ao telemóvel. Podes convidar um amigo, conhecer outra dupla na sala e conversar no chat da mesa.</p>
                            <a className={styles.more} href="#modos">Como entrar numa mesa <ArrowDown size={17} aria-hidden /></a>
                        </div>
                    </div>
                </section>
                <section id="modos" className={styles.modes} aria-labelledby="modes-title">
                    <div className={styles.wrap}>
                        <h2 id="modes-title">Onde queres jogar?</h2>
                        <div>
                            <h3>Partida de treino</h3>
                            <p>Experimenta as cartas ao teu ritmo com três jogadores automáticos. Não precisas de conta nem de créditos.</p>
                            <Link href="/demo" className={styles.more}>Começar o treino <ArrowRight size={17} aria-hidden /></Link>
                        </div>
                        <div>
                            <h3>Mesa online</h3>
                            <p>Confirma a participação, o segundo factor e a aprovação do teu documento. Escolhe uma mesa e convida amigos.</p>
                            {demoCreditsEnabled ? <Link href={signupHref} className={styles.more}>Criar conta grátis <ArrowRight size={17} aria-hidden /></Link> : <p>Mesas temporariamente indisponíveis.</p>}
                        </div>
                    </div>
                </section>

                <section id="duvidas" className={styles.faq} aria-labelledby="faq-title">
                    <div className={styles.wrap}>
                        <div>
                            <p className={styles.kicker}>Antes de jogar</p>
                            <h2 id="faq-title">Perguntas<br />frequentes</h2>
                            <Link href="/p/contactos" className={styles.more}>Falar com o apoio <ArrowRight size={17} aria-hidden /></Link>
                        </div>
                        <div className={styles.answers}>
                            {questions.map(([question, answer]) => (
                                <details key={question} name="faq">
                                    <summary>{question} <ChevronDown aria-hidden size={19} /></summary>
                                    <p>{answer}</p>
                                </details>
                            ))}
                        </div>
                    </div>
                </section>
                <section className={styles.trust} aria-labelledby="trust-title">
                    <div className={styles.wrap}>
                        <ShieldCheck aria-hidden size={32} />
                        <div>
                            <h2 id="trust-title">Participação responsável</h2>
                            <p>Joga por convívio. Podes definir uma pausa na tua conta e continuar a falar com o apoio. Esta demonstração só utiliza créditos fictícios. A licença ainda não foi concedida. {institutional.applicant} é a entidade requerente e futura operadora.</p>
                            <nav aria-label="Informações sobre a demonstração">
                                <Link href="/p/seguranca">Segurança e infraestrutura</Link>
                                <Link href="/p/jogo-responsavel">Jogo responsável</Link>
                                <Link href="/p/termos">Termos da demonstração</Link>
                            </nav>
                        </div>
                    </div>
                </section>
            </main>
            <GlobalFooter />
        </div>
    )
}
