# Decisões e provas para fechar a preparação

**Situação em 30 de dezembro de 2026 UTC** · Documento de trabalho local, sem submissão ao laboratório. O registo reúne os temas em aberto da [matriz](matriz.md). Os grupos correspondem a decisões internas de acompanhamento. A quantidade de requisitos aplicáveis só pode ser fechada depois da definição formal do âmbito.

## Registo de dependências

A [revisão dos serviços alojados](operacao-alojada.md) separa disponibilidade, reconstrução local e retoma integral. Operações deve validar o ponto de cópia autorizado, a custódia, o destino e os limites de perda e de tempo. Segurança e engenharia devem rever os três grupos com [desvios de catálogo](esquema.md) e a [proposta de auditoria](../../supabase/maintenance/owner-expiry-audit.sql) antes de qualquer alteração alojada. O teste [MFA local](restauro-mfa.md) e a [preparação dos aparelhos](dispositivos/README.md) não fecham a decisão de retoma.

Actualização de 30 de dezembro de 2026. A [verificação da hora e dos privilégios](seguranca-e-hora.md), o [ensaio local de apoio](ensaio-automatizado.md) e a [recuperação local com registos de transacções](recuperacao-verificada.md) avançaram os grupos 5 e 6. O [restauro com volumes diferentes](infraestrutura-restauro.md) e a [reconstrução da aplicação a partir do Git](recuperacao-aplicacao.md) complementam essas provas. A confirmação formal e a validação do ambiente alojado permanecem com os respectivos responsáveis.

| Grupo | Quem deve decidir ou validar | O que falta para fechar |
|---|---|---|
| 1 · Âmbito e jurisdição | Operador, IGJ e laboratório | Confirmação escrita da entidade operadora, classificação da Sueca em dupla, território, versão aplicável da norma e componentes incluídos. Delimitar treino, chat, bot, afiliação e eventual operação monetária. |
| 2 · Regras de jogo e interrupção | Produto, operação e laboratório | Regulamento aprovado com prazo, ausência, saída, suspensão, retoma, empate, anulação, compensação e recurso. Identificar quem pode suspender e anular. Aprovar ou substituir a regra ensaiada. |
| 3 · Elegibilidade e protecção do jogador | Operador, privacidade e conformidade | Política de idade e documento, contas duplicadas, limites, exclusão, encerramento e reactivação. Resolver a entrada com saldo inicial sem BI, o ponto de verificação documental e o canal seguro. O critério de BI existente protege apenas os acréscimos de créditos. |
| 4 · Território e dispositivos | Operador e equipa de segurança | Método de localização aceite, fornecedor, sessão, duração da decisão, indisponibilidade, fronteiras e minimização de dados. Repetir em aparelhos reais, com troca de rede e operadoras locais. Guardar as duas [fichas de ensaio](dispositivos/README.md) da mesma versão. |
| 5 · Operação, hora e recuperação | Operações e responsável de continuidade | Aprovar ambiente equivalente e fonte de tempo, demonstrar persistência após reinício, alertas recebidos e reconhecidos e execução do agendador sob falha. Aprovar tempos e perda máxima de dados. Ensaiar restauro integral do serviço alojado num destino isolado, incluindo Auth, objectos privados, gestão das chaves, DNS, certificados, email, alertas e tarefas agendadas. Reconciliar dados e aprovar o regresso ao serviço. |
| 6 · Relatórios e integridade | Operador, suporte e privacidade | Campos, destinatários e retenção dos relatórios. Preservação resistente a alterações. Separação de funções, tratamento de conluio e contas relacionadas, direito de contestação e revisão fundamentada. |
| 7 · Revisão independente | Laboratório e avaliadores autorizados | Plano aceite de ensaios do gerador, volume e formato de amostras e avaliação independente de segurança. Registar o tratamento dos resultados e repetir na versão candidata. |
| 8 · Versão e custódia | Engenharia, operações e revisor independente | Reconciliar a sequência SQL com o destino aprovado, fixar código, dependências, imagens e compilação de entrega. Recolher os resultados finais dessa versão. Assinar e conservar a referência por canal separado, registar alterações e destinatários. |

## Casos que precisam de uma escolha explícita

| Ocorrência | Comportamento observado | Decisão a registar |
|---|---|---|
| Jogador perde rede | O prazo continua. A jogada automática cabe ao servidor quando termina o tempo. O cliente recupera o estado ao regressar. | Quando começa a ausência formal, quem recebe o aviso e em que condições se suspende a equipa ou a partida? |
| Jogador activa uma pausa em espera | O convidado sai e recupera a entrada. A pausa do anfitrião cancela a mesa em espera e reembolsa todos. Se a distribuição terminou antes, a partida continua pelo mecanismo automático. | Validar a regra de demonstração e a comunicação ao jogador. Aprovar a versão de consentimento, a eventual reconfirmação e o tratamento de lugares anteriores à migração. |
| Operador suspende a admissão | As admissões já autorizadas terminam antes da confirmação da pausa. As novas ficam bloqueadas. | As mesas activas terminam, ficam suspensas ou entram em revisão? Quem decide a retoma? |
| Incidente com partida activa | O [exercício](continuidade.md) preservou o tempo restante. A anulação de teste exigiu outro revisor e devolveu as quatro entradas sem taxa. | Que causas autorizam a anulação, quais as competências, o prazo de recurso e o destino de cada crédito? |
| Contestação da partida | A denúncia fica ligada à mesa. O encerramento requer uma resposta à última mensagem do jogador. | Quem pode decidir, reabrir ou rever o próprio caso, como preservar a fundamentação e por quanto tempo? |
| Identidade e território | O beta usa autodeclaração. O fornecedor territorial só foi simulado. | Que dados podem ser recolhidos e em que acções deve ser exigida confirmação independente? |

## Critério de passagem

Para cada decisão, registar referência, versão afectada, responsável, data UTC, fundamento, aprovação e prova de repetição. Classificar como inaplicável apenas com justificação aceite. Manter o produto em demonstração com créditos fictícios enquanto houver decisões necessárias por concluir.

Depois de aprovada a política, integrar **apenas** as regras aceites e repetir as provas de falha, concorrência, privacidade e reconciliação. Os ficheiros `tests/fixtures/gli-continuity.sql` e `tests/fixtures/gli-territory.sql` são experiências em bases descartáveis. Não fazem parte da sequência de publicação.

[Provas locais](continuidade.md) · [Procedimento de pré-submissão](submissao.md) · [Matriz de requisitos](matriz.md)
