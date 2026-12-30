import DocumentStaticPage from '@/components/layout/document-static-page'
export default function Page() {
    return <DocumentStaticPage title="Identidade e fase de testes" lastUpdated="30 de dezembro de 2026">
            <h2>Situação atual</h2>
            <p>O Clube da Sueca está em beta com créditos fictícios. A licença para operar com dinheiro real em Moçambique está pendente. Esta página não declara aprovação regulatória nem certificação de identidade.</p>
            <h2>Registo e idade</h2>
            <p>O registo pede nome, data de nascimento, nacionalidade e email. A plataforma destina-se a maiores de 18 anos. A indicação destes dados não equivale a verificação documental.</p>
            <h2>Documentos e pagamentos</h2>
            <p>Consulte a Carteira para saber se pode adicionar créditos fictícios. Em algumas versões, o servidor verifica se existe um registo de identidade válido para esta operação. O registo da conta e a declaração de maioridade não substituem essa verificação.</p>
            <p>Esta interface não recebe documentos. Para esclarecer um bloqueio, contacte o Suporte sem enviar o BI, fotografias, dados de carteira móvel ou PIN. Não há levantamentos no beta.</p>
    </DocumentStaticPage>
}
