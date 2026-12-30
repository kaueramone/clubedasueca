# Publicação da demonstração com identidade existente

## Âmbito

Esta actualização mantém a operação em beta, com créditos fictícios. Não repõe saldos, não activa pagamentos e não abre o envio de documentos. Os registos de identidade da versão anterior permanecem privados. A adição de créditos continua a exigir um registo válido quando o módulo documental está instalado. Quem não o tiver pode usar o treino e, se cumprir as condições de participação, jogar com o saldo disponível. O apoio não deve pedir fotografias por email ou chat.

A página de registo preserva o código do link de referência até à primeira declaração de elegibilidade. A base valida o titular, o afiliado, a pausa e a unicidade. O endereço de produção da Vercel também é aceite por correspondência exacta.

A [hora de WebSockets](websockets.md) foi executada sobre a aplicação `8d2aee0`. Para conferir o manifesto e gerar o pacote com os ficheiros medidos, usar uma cópia limpa de `db1bf57`, que acrescentou os resultados. As alterações posteriores de registo, domínio e manutenção têm testes próprios. Não houve ensaio de carga no serviço alojado.

## Histórico de migrações

O histórico alojado anterior termina em `20261027221119_admin_mfa`. A instalação já inclui a validação do prazo de jogada, as três migrações de identidade e a revisão de segurança. Algumas datas diferem das originais do repositório. Comparar conteúdo e contratos antes de decidir o que falta. Não voltar a executar o histórico completo, substituir documentos, reescrever versões ou executar o script de reposição de créditos.

O [gerador da transação](../../supabase/maintenance/participation-release.cjs) usa a ordem explícita de [instalação](../../tests/database-schema.cjs). Junta `20261011153404_prelicense_participation_controls` e as 16 migrações de 29 de dezembro, até `20261229231000_waiting_pause`. A instalação alojada guarda o conjunto numa só entrada, `participation_multiplayer_and_support`. A presença desta entrada e dos 27 controlos confirma que estes 17 ficheiros já foram aplicados. Para actualizações seguintes, partir desta base e aplicar apenas os incrementos posteriores. Uma instalação limpa usa a sequência individual de testes.

O SHA-256 do SQL em UTF-8 com LF é `f3ce2eb55fa3de766c3ff25a000a74277d5c875c28fe09337efbd2e7e7829044`. O gerador escreve apenas em stdout. O executor deve envolver todo o SQL numa transação. Nunca usar um cliente com confirmação individual de cada instrução.

## Verificação e recuperação

1. Correr `npm run lint`, `npm run typecheck`, `npm test` e `npm run test:db`. Com os pré-requisitos de PostgreSQL nativo do [ensaio local](homologacao-local.md), correr `node tests/participation-release.cjs`. Este último usa duas ligações locais e verifica mesa aberta, bloqueio concorrente, reversão por falha de privilégio, aplicação completa e recusa de repetição.
2. Confirmar a versão de origem, o modo beta, os privilégios, a ausência de mesas abertas, os agendamentos activos, a validação MFA e os totais agregados antes da transação. A própria transação bloqueia escritas nas mesas sem aguardar e recusa a actualização se houver alguma em espera ou a jogar. Uma falha nos [27 controlos](preflight.sql) também anula a operação.
3. Conferir os controlos, a publicação Realtime de oito tabelas e os totais após a transação. A jogada passa a exigir o quarto parâmetro com o instante do turno. Pedir a quem tenha uma sessão antiga para recarregar a página. O primeiro acesso às mesas requer a declaração de participação.
4. Publicar a aplicação correspondente e validar a página inicial, registo, treino, rotas privadas e execução do relógio. Se falhar a transação, manter a aplicação antiga. Após a confirmação, preferir uma correcção compatível com a nova base. Se a aplicação apresentar falhas, suspender entradas durante a recuperação. A versão de outubro isoladamente não suporta a nova RPC. Não devolver acesso à jogada antiga, apagar registos ou retirar as pausas.
