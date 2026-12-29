# Prazos do cliente e retoma da ligação

A mesa usa o prazo de 30 segundos e a hora do PostgreSQL. O contador desconta a viagem completa da primeira resposta e avança com `performance.now()`. Uma leitura lenta do mesmo turno não reinicia o prazo nem desconta novamente a viagem. O contador pode chegar a zero antes do servidor. Nessa margem, o cliente volta a consultar a mesa uma vez. Só pede a jogada automática quando a hora do servidor já a permite segundo a estimativa conservadora. O PostgreSQL decide sempre.

Ao perder a rede, ocultar a página ou sair da vista, a mesa cancela as leituras e limpa a carta seleccionada. A retoma exige um estado autorizado actual. Cada envio manual preserva o texto integral de `turn_started_at`, incluindo microssegundos. A [migração do turno](../../supabase/migrations/20261229175804_expected_turn.sql) compara esse valor sob bloqueio antes de aplicar a carta. Uma carta antiga não pode ser aproveitada na próxima vez do mesmo jogador. Actualizar a aplicação e a RPC em conjunto. Clientes antigos têm de recarregar.

A [migração dos convites](../../supabase/migrations/20261229174800_invite_deadlines.sql) fixa cinco minutos no servidor e junta validação, entrada e resposta numa transacção. Ao regressar, o cliente recupera até 20 convites pendentes. A proposta aleatória conserva o prazo próprio de 60 segundos. Ambos os contadores descontam o transporte.

## Provas locais de 29 de dezembro de 2026

| Comando | Resultado |
| --- | --- |
| `node tests/server-clock.cjs` | Passou em 24 horas virtuais, 72 partidas com quatro vistas e 40 turnos de 30 segundos. Foram 59 761 leituras, 9 359 perdas e 7 961 retomas. O maior desvio no contador foi de 1 s. O limite calculado para pedir a jogada automática ficou no máximo 1 168 ms após o prazo e nunca antes. |
| `node tests/multiplayer-sync.cjs` | Passou com 100 cortes consecutivos, respostas antigas entregues após o cancelamento, limite de leitura de 10 s e restauro da página em memória. |
| `node tests/table-state.cjs`, `node tests/invite-client.cjs` e `node tests/random-table-ui.cjs` | Passaram a preservação dos microssegundos, a rejeição de carimbos ausentes, o atraso da resposta, o toque duplicado e o pedido expirado. |
| `node tests/invite-deadlines.cjs` | Passaram isolamento, expiração, substituição de convite, pausa da conta, equipa cheia, débito único e distribuição de 40 cartas em PostgreSQL isolado com PGlite. |

A simulação usa três ligações com 20–259 ms de ida e 20–319 ms de volta e uma com 20–969 ms e 20–1 169 ms, respectivamente. Há alterações do relógio do dispositivo até quatro dias para ambos os lados. O ensaio mede os cálculos com tempos sintéticos. Não mede o agendamento real do navegador, a cobertura móvel ou a sincronização entre máquinas. A verificação de UTC, alertas de desvio e fontes de tempo do ambiente candidato permanece separada.

## Espera por um bloqueio na base

A atribuição anterior de `now()` usava o início da transacção. Num teste com espera de 1,3 s pela mesa, o turno seguinte ficou com 28 621 ms. A [correcção](../../supabase/migrations/20261229181100_turn_clock_after_locks.sql) usa `clock_timestamp()` quando insere a jogada e quando avança o turno ou a vaza, inclusive se o vencedor joga outra vez. Atribuir o tempo no mesmo registo evita uma segunda notificação de mesa. O tempo de entrega ao cliente continua a contar no prazo.

O [teste com relógio real](../../tests/locked-deadlines.cjs) cria um PostgreSQL descartável e verifica a espera em `pg_locks`. Na [repetição de cinco minutos](evidencias/movel-bloqueios.json), a primeira jogada foi aceite e restavam 29 997 ms ao jogador seguinte na leitura de controlo. O pedido seguinte já aguardava 2 167 ms antes de expirar. O bloqueio foi libertado 195 ms depois do prazo. A carta manual foi recusada e dois trabalhadores produziram uma só jogada automática. Um convite que ficou retido até 182 ms depois dos cinco minutos expirou mesmo com a aceitação iniciada antes do limite. A repetição da resposta não alterou a decisão. Houve um registo de decisão, zero lugares e zero débitos para o convidado.

Executar `npm run test:deadlines` com PostgreSQL 17 local. A medição exclui rede, autenticação alojada e o agendador HTTP. [Resultados da carga móvel](homologacao-movel.md)
