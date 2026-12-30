import DocumentStaticPage from '@/components/layout/document-static-page'
import Link from 'next/link'
export default function Page() {
    return <DocumentStaticPage title="Como jogar Sueca" lastUpdated="30 de dezembro de 2026">
            <h2>Quatro jogadores em duas equipas</h2>
            <p>Pratique sem conta contra três jogadores automáticos. Para jogar online, confirme a participação, o segundo factor e a <Link href="/p/kyc" className="underline">aprovação do documento</Link>. A partida começa com quatro jogadores, com os parceiros frente a frente.</p>
            <h2>Regras</h2>
            <p>São 40 cartas e dez vazas. É obrigatório assistir ao naipe de saída se o tiver na mão. A equipa com mais de 60 pontos vence; 60–60 é empate. Ás vale 11, sete 10, rei 4, valete 3 e dama 2 pontos.</p>
            <h2>Créditos e taxa simulada</h2>
            <p>Só existem créditos fictícios nesta fase. A taxa é de 20% do pote: quatro entradas de 100 formam 400; a equipa vencedora recebe 320, ou 160 por jogador. Num empate, as entradas são devolvidas integralmente e a taxa é zero. Os saldos serão repostos a zero no lançamento oficial.</p>
    </DocumentStaticPage>
}
