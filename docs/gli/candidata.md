# Revisão local para pré-avaliação

Esta página documenta a revisão anterior. Para a [nova execução de uma hora](websockets.md), usar a amostra da pasta `websockets`. O inventário original de 461 ficheiros só coincide com a cópia arquivada desta revisão.

Recolha de 29 de dezembro de 2026 às 23h09 UTC, 30 de dezembro à 01h09 em Maputo. Demonstração com créditos fictícios. **Preparada para revisão interna.** O âmbito do laboratório, a versão de entrega e a aprovação da operação continuam em aberto.

Começar pelo [guião da primeira conversa](perguntas-laboratorio.md). Para uma demonstração acompanhada, o [roteiro com quatro jogadores e um administrador](ensaio-assistido.md) inclui resultados esperados, cálculos, provas de privacidade, recuperação, denúncia, pausa e um modelo para anotar desvios. A sessão com os cinco perfis ainda tem de ser executada em ambiente autorizado.

## Como a candidata foi actualizada

Na base descartável, a instalação anterior à actualização já tinha contas, uma partida terminada, outra com sete jogadas, duas mesas em espera, contestações e propostas. A [actualização incremental](evidencias/candidata/atualizacao.json) partiu da revisão `204000` e aplicou estas mudanças por ordem.

| Revisão | Alteração |
|---|---|
| [220300](../../supabase/migrations/20261229220300_validate_deck.sql) | Valida as 40 cartas antes de distribuir. |
| [220500](../../supabase/migrations/20261229220500_offer_expiry.sql) | Volta a verificar a validade da proposta após esperar pela carteira e expira propostas sem resposta. |
| [221500](../../supabase/migrations/20261229221500_support_reassignment.sql) | Liga a denúncia à partida e permite transferir pedidos quando o agente perde acesso. |
| [222000](../../supabase/migrations/20261229222000_serialize_beta_pause.sql) | Ordena a pausa do operador e as admissões concorrentes. |
| [222200](../../supabase/migrations/20261229222200_support_resolution.sql) | Impede o fecho de denúncias sem resposta à última mensagem do jogador. |
| [231000](../../supabase/migrations/20261229231000_waiting_pause.sql) | Liberta lugares e repõe créditos ao activar uma pausa em espera. Impede o início com um lugar de uma conta já em pausa. |

A actualização preservou 324 registos em 47 tabelas e os contratos das 91 funções anteriores. A comparação com a instalação limpa incluiu 97 rotinas, 70 políticas e 9 gatilhos. Os 27 controlos do [diagnóstico SQL](preflight.sql) passaram após a actualização. Na base anterior, sete assinalaram diferenças. Esta comparação usa o perfil local sem módulo documental e sem tráfego durante as alterações de estrutura. A variante documental foi exercitada separadamente em PGlite. O esquema inicial do laboratório usa equivalentes locais de serviços externos.

**Regra adoptada para a demonstração.** Quando o convidado activa uma pausa em espera, a sua entrada é devolvida. Se o anfitrião a activa, a mesa em espera é cancelada e os ocupantes são reembolsados. Se a distribuição terminou primeiro, a partida continua com os prazos automáticos. Uma pausa anterior à migração pode deixar um lugar em espera. O início é bloqueado sem identificar a conta. Sair, cancelar ou voltar a activar a pausa permite libertar o lugar. Antes de transpor a mudança, reconciliar esses lugares com os movimentos, validar o regulamento e decidir sobre nova aceitação dos termos. A referência de consentimento existente foi mantida.

## Evidências e limites

| Ensaio local | Resultado |
|---|---|
| [Pausa e distribuição](evidencias/candidata/pausa.json) | Ambas as ordens observadas com bloqueios reais, duas mesas simultâneas, 14 saldos e zero reembolsos repetidos. |
| [25 mesas](evidencias/candidata/mesas.json) e [pesquisa aleatória](evidencias/candidata/propostas.json) | 140 contas sintéticas por cenário, 100 recibos e 25 liquidações no primeiro. No segundo, 120 decisões, 96 repetições da confirmação e zero inconsistências. |
| [Último lugar e propostas](evidencias/candidata/lugares.json) | Um lugar atribuído entre quatro concorrentes. Noutro cenário de fronteira, 204 propostas expiraram sem criar entradas ou débitos. O conjunto usa 217 perfis SQL fictícios em nove ligações nativas, sem Auth ou conexões alojadas. |
| [Prazos](evidencias/candidata/prazos.json) e [relógio](evidencias/candidata/relogio.json) | Dois trabalhadores produziram uma só jogada automática. Convite expirado após cinco minutos, sem débito. Desvio WSL menos Windows de −0,003 ms na leitura. A hora de referência externa continua por provar. |
| [Falhas de rede simuladas](evidencias/candidata/movel.json) | Seis respostas perdidas após a gravação, quatro vistas recuperadas e 40 cartas únicas. A mesma chave de chat originou uma mensagem. Uma chave nova permite repetir o texto. No navegador, conservar o separador, confirmar o histórico e evitar reenviar após perda da chave. O navegador conserva até oito tentativas por dez minutos, sem guardar o texto e apenas em memória se o armazenamento falhar. |
| [Acesso e identidade](evidencias/candidata/acesso.json) | A carteira verifica disponibilidade e a interface bloqueia recargas se não consegue confirmar o estado. A variante documental exige registo válido para recarregar. Os créditos iniciais continuam a permitir entrar sem BI na demonstração. |
| [Tratamento de denúncias](evidencias/candidata/apoio.json) | Duas recusas de fecho prematuro, histórico mantido e restrição de acesso após retirada de privilégios. Resumo sem referências de sessão, identificadores de partida ou conteúdo dos pedidos. A pesquisa por referência e a paginação de 1 003 mensagens usaram transporte simulado. |
| [Falhas do baralho](evidencias/candidata/baralho.json) e [amostra](evidencias/candidata/amostra/manifesto.json) | Doze falhas controladas. Mil baralhos completos na recolha normal. É uma verificação funcional. O laboratório precisa de indicar volume, formato e ensaios de aleatoriedade. |
| [Período](evidencias/candidata/periodo.json) e [restauro](evidencias/candidata/recuperacao.json) | Zero divergências de recibos. A cópia danificada foi recusada. Depois do restauro físico, a partida retomou em cerca de 4,53 s desde a paragem. O ensaio cobre a base nativa. |
| [Chromium](evidencias/candidata/publico.json) e [verificações](evidencias/candidata/validacao.json) | Seis páginas públicas em 360 × 800 e 1366 × 768. Compilação temporária com fontes locais e sem credenciais. Passaram tipos, testes e 411 verificações da base. O lint teve 93 avisos e zero erros. |
| [Suspensão](evidencias/candidata/suspensao.json) e [território](evidencias/candidata/territorio.json) | Experiências com regras e fornecedor simulados. Permanecem fora das migrações da plataforma. |

O [ensaio de uma hora](entregas-realtime.md) teve 23 850 entregas esperadas e observadas na versão anterior. A [revisão de sete minutos](continuidade.md) pertence à fase seguinte. Nesta candidata, o teste de 25 mesas usou PostgreSQL nativo. Repetir a cadeia completa com Auth, MFA, PostgREST, WebSockets e navegadores na versão acordada. A capacidade para centenas de mesas em produção continua por validar.

## Reproduzir e conservar

Com Node 24, dependências já instaladas e os [pré-requisitos locais](submissao.md), executar a partir da raiz. A verificação do manifesto e a criação do pacote funcionam sem arrancar uma base. O comando de actualização cria instâncias temporárias e não aceita um endereço de base de dados externa.

```powershell
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
npm run gli:kit
npm run test:upgrade
npm run test:continuity
npm run test:capacity
npm run test:offers
npm run test:mobile
npm run test:deadlines
```

Para o teste público, configurar `SUECA_PLAYWRIGHT` com o caminho local de `playwright-core` e `SUECA_CHROMIUM` com o executável instalado e executar `npm run test:public`. A revisão não utilizou o formulário de autenticação externo.

O [manifesto](evidencias/candidata/amostra/manifesto.json) identifica 461 ficheiros de origem e 17 resultados locais. A base Git contém alterações locais. Não é uma versão assinada. O pacote de consulta contém uma página para impressão, os resultados, a amostra, as referências dos ficheiros e um verificador independente de bibliotecas externas. Não contém o código da aplicação, as sessões de teste ou a base.

Abrir `index.html` após extrair o pacote inteiro. Na pasta extraída, executar `node verificar.cjs`. Acrescentar o SHA-256 do inventário recebido separadamente para comparar a referência. Preservar cada revisão separadamente. Ao mudar código ou configuração, repetir os ensaios afectados antes de gerar nova referência. O [registo de pendências](decisoes.md) distingue as oito áreas que requerem decisões, comprovação operacional ou avaliação externa.
