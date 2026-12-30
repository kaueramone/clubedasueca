import DocumentStaticPage from '@/components/layout/document-static-page'
import Link from 'next/link'
export default function Page() {
    return <DocumentStaticPage title="Créditos de teste" lastUpdated="30 de dezembro de 2026">
            <h2>Beta sem pagamentos</h2>
            <p>Consulte a Carteira para saber se pode adicionar créditos de teste. Quando disponível, a operação é gratuita. Não pedimos telefone financeiro, PIN nem autorização de pagamento.</p>
            <h2>Disponibilidade</h2>
            <p>A adição de créditos exige participação activa, segundo factor confirmado na sessão e <Link href="/p/kyc" className="underline">verificação de identidade</Link> com documento aprovado. Na avaliação, use apenas dados e imagens fictícios.</p>
            <p>Se a adição estiver bloqueada, consulte o aviso na Carteira. Pode pedir esclarecimentos no Suporte sem enviar o BI, fotografias, códigos do autenticador ou dados financeiros.</p>
            <h2>Sem valor monetário</h2>
            <p>Os créditos, prémios, bónus e comissões do beta são fictícios, não são convertíveis em dinheiro e não podem ser levantados.</p>
            <h2>Lançamento futuro</h2>
            <p>A operação com dinheiro real aguarda aprovação da licença em Moçambique e a contratação de um prestador de pagamentos. Métodos, limites e prazos serão publicados quando estiverem confirmados.</p>
    </DocumentStaticPage>
}
