# Suspeita de conluio e continuidade do apoio

**Resultado local · 29 de dezembro de 2026.** A [prova nativa](evidencias/continuidade/apoio.json) acompanhou uma denúncia desde a abertura até à segunda decisão. Regista mesa, pedido, sessões sintéticas, autores, alterações de acesso e respostas. O ensaio correu em PostgreSQL 17.12 temporário com contas e créditos fictícios.

## Caso exercitado

1. Os mesmos quatro jogadores concluíram cinco partidas, com 200 jogadas e 20 recibos. Na última mesa, um participante comunicou uma suspeita sobre os lugares 1 e 3. O servidor confirmou a participação e gravou a referência da mesa, o pedido e a primeira mensagem numa transacção. O pedido seguiu para revisão humana.
2. A triagem identificou duas duplas recorrentes, quatro pares de adversários e um grupo repetido. O revisor encontrou a mesa e os lugares indicados na amostra. Respondeu ao jogador explicando que a repetição, isoladamente, era insuficiente para concluir que existiu conluio. Encerrou o pedido e repetiu a operação sem duplicar mensagens.
3. Após o bloqueio do revisor, o jogador pediu nova revisão no mesmo pedido. Outro administrador assumiu o caso, fundamentou a manutenção do resultado e encerrou-o. O jogador pôde ler ambas as respostas. O histórico final contém oito mensagens. As linhas de jogo, contas, movimentos, recibos e receitas permaneceram iguais às anteriores à denúncia.

## Autorização e concorrência

| Situação | Resultado verificado |
| --- | --- |
| Outro jogador da mesa ou conta exterior | Sem acesso ao pedido ou às mensagens. Só participantes podem associar a mesa. Repetir a referência no assunto de um pedido geral deixa o vínculo vazio. |
| Administrador sem nível de garantia, com AAL1 ou com AAL2 apenas nos metadados pessoais | Fila, triagem e escrita administrativa recusadas. O erro simulado de verificação das credenciais impediu a atribuição. |
| Administrador activo com AAL2 | Pode consultar a fila. A atribuição protege o pedido contra resposta e tomada de controlo por outro administrador. |
| Bloqueio ou remoção da função de administrador | A mesma sessão perdeu acesso aos pedidos de terceiros. O sucessor teve de assumir explicitamente o pedido. A auditoria registou o motivo, o responsável anterior e o novo. |
| Duas tentativas de assumir o mesmo pedido | A segunda ligação esperou pelo bloqueio da primeira. Após a confirmação, a segunda recebeu `42501`. |
| Falha simulada na auditoria da transferência | A transacção reverteu. Mantiveram-se o responsável e o histórico anteriores. |

A [migração](../../supabase/migrations/20261229221500_support_reassignment.sql) conserva a abertura de pedidos gerais. Uma ligação estruturada exige uma partida em curso ou concluída. A decisão é registada na conversa privada. A auditoria da atribuição e da mudança de estado omite o texto das mensagens. Os nomes `supervisor`, `reviewer` e `successor` identificam três contas com a mesma função administrativa. Os campos `previous_status` e `new_status` do bloco `access` representam o bloqueio da conta.

## Repetição e limites

Executar [`node tests/gli-support.cjs`](../../tests/gli-support.cjs) com os binários nativos acessíveis pelo ambiente de testes. A opção `--write` só grava a prova se o ficheiro ainda não existir. O [adaptador](../../tests/gli-support-actions.cjs) executa as acções de servidor do projecto com os papéis SQL e as políticas de acesso reais da base descartável. Simula a identidade, o transporte e a actualização da cache. Os identificadores de sessão no relatório provêm do ensaio. A auditoria de perfis guarda autor e alvo sem o identificador da sessão.

A primeira prova antecede a [obrigatoriedade de resposta](../../supabase/migrations/20261229222200_support_resolution.sql). A [repetição posterior](evidencias/continuidade/resposta.json) confirma a recusa de fecho de denúncias sem resposta à última mensagem do jogador, tanto no pedido inicial como após reabertura. Os resumos dos ficheiros identificam a versão de cada ensaio. A verificação técnica comprova a existência de resposta. A apreciação do fundamento continua a cargo do responsável.

As duas provas nativas usam autenticação simulada. Uma [terceira prova com GoTrue e PostgREST locais](evidencias/continuidade/mfa.json) confirmou dois factores TOTP, o bloqueio do fecho sem resposta e a perda de acesso após retirada da função na mesma sessão AAL2. A revogação do próprio token, a interface de apoio e a entrega em tempo real exigem ensaios próprios. A remoção da função foi exercitada por SQL autenticado, sem botão próprio na interface. O procedimento humano, a segregação de funções e a retenção dos casos carecem de aprovação.
