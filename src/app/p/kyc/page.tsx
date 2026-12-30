import DocumentStaticPage from '@/components/layout/document-static-page'
import Link from 'next/link'
export default function Page() {
    return <DocumentStaticPage title="Identidade e fase de testes" lastUpdated="30 de dezembro de 2026">
            <h2>Situação atual</h2>
            <p>O Clube da Sueca está em beta com créditos fictícios. A licença para operar com dinheiro real em Moçambique está pendente. Esta página não declara aprovação regulatória nem certificação de identidade.</p>
            <p><strong>Na avaliação, use apenas dados e imagens fictícios. Não envie documentos reais.</strong></p>
            <h2>Quem precisa de verificação de identidade?</h2>
            <p>Para criar uma mesa online, entrar numa partida ou adicionar créditos de teste, precisa de um documento aprovado e de confirmar o segundo factor na sessão. Pode praticar no <Link href="/demo" prefetch={false} className="underline">treino sem conta</Link> sem enviar documentos.</p>
            <h2>Como funciona</h2>
            <ol className="list-decimal space-y-3 pl-5">
                <li>Em <Link href="/dashboard/responsible" prefetch={false} className="underline">Participação responsável</Link>, confirme que reside e joga em Moçambique. A idade mínima é de 18 anos.</li>
                <li>Em <Link href="/dashboard/limits" prefetch={false} className="underline">Segurança e limites</Link>, configure a aplicação de autenticação e confirme o segundo factor antes de enviar o documento.</li>
                <li>Abra <Link href="/dashboard/profile#documento" prefetch={false} className="underline">Documento de identificação no Perfil</Link>. Escolha o tipo de documento com fotografia, forneça as imagens pedidas e confira os dados antes de autorizar o envio.</li>
                <li>Aguarde a revisão manual por um administrador. O nome completo e a data de nascimento devem corresponder ao perfil. O revisor verifica a fotografia, a idade, a validade e a correspondência dos dados. O mesmo documento não pode estar aprovado em duas contas.</li>
            </ol>
            <h2>Depois do envio</h2>
            <p>Consulte a decisão no Perfil. Um novo envio substitui o anterior e exige nova aprovação. Se o documento expirar ou a aprovação for revogada, as novas entradas e a adição de créditos ficam bloqueadas. A revisão não comprova a autenticidade junto da entidade emissora nem a localização do jogador.</p>
            <p>Para esclarecer uma recusa, contacte o <Link href="/dashboard/support" prefetch={false} className="underline">Suporte</Link>. Não envie o BI, fotografias, códigos do autenticador, PIN ou dados financeiros por chat ou email. Consulte a <Link href="/p/privacidade" className="underline">Política de Privacidade</Link> para saber como os dados são tratados.</p>
    </DocumentStaticPage>
}
