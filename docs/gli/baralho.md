# Distribuição interrompida e retoma

**Resultado local · 29 de dezembro de 2026.** A [prova nativa](evidencias/continuidade/baralho.json) passou em PostgreSQL 17.12 temporário com pgcrypto 1.3, contas sintéticas e créditos de teste. A [migração](../../supabase/migrations/20261229220300_validate_deck.sql) valida o baralho antes de escrever a primeira mão. Exige um vector unidimensional indexado de 1 a 40 e a presença de cada uma das 40 cartas da Sueca. A validação conserva a ordem gerada e a abertura da mesa numa só transacção.

## Falhas verificadas

| Saída simulada | SQLSTATE | Casos |
| --- | --- | ---: |
| Gerador indisponível | `55000` | 1 |
| Baralho nulo ou vazio, 39 ou 41 cartas, índice inicial zero, matriz 4 × 10 | `2202E` | 6 |
| Décima carta nula, duplicado, naipe ou valor desconhecido, letra com capitalização diferente | `22023` | 5 |

Em cada caso o [teste](../../tests/gli-deck.cjs) substituiu o gerador dentro da transacção da quarta entrada. Dois contadores exclusivos da base descartável, que sobrevivem à reversão, confirmaram uma chamada ao gerador e zero escritas de mãos. A resposta recusou a entrada sem expor cartas nem o diagnóstico simulado.

A mesa ficou em espera com três lugares e os três débitos anteriores. A quarta conta manteve os 100 créditos originais. A comparação integral das linhas de jogo, saldos, movimentos, auditoria, recibos e liquidação confirmou a reversão. Cinco contas, incluindo uma exterior à mesa, consultaram a mesa e os lugares sem ver cartas ou trunfo.

Após a reposição automática do gerador, a nova entrada deixou 90 créditos na quarta conta e abriu a mesa com quatro mãos de dez cartas distintas. A posição 1 abriu e a décima carta determinou o trunfo. Cada jogador viu apenas a sua mão. A conta externa perdeu o acesso à mesa. Repetir a entrada manteve saldos, cartas e início do turno. O teste confirmou a restrição de execução directa pelos clientes e a conservação de uma permissão explícita do serviço na substituição da função.

## Identidade e limites da prova

O SHA-256 dos bytes UTF-8 de `pg_get_functiondef('private.secure_sueca_deck()'::regprocedure)` foi `7477fd215df66ddc7daf912226b748cca7a0c75cefec492fb7e7b3e53b8bd902`. Coincide com o [manifesto anterior](evidencias/entregas/amostra/manifesto.json) de PostgreSQL 17.6. A prova conferiu o resumo da amostra e a estrutura dos 1 000 baralhos arquivados. O distribuidor mudou. Esta comparação limita-se à definição do gerador e aos dados da amostra.

Executar `node tests/gli-deck.cjs` com os binários nativos acessíveis pelo ambiente de testes. A opção `--write` grava a prova apenas se o ficheiro ainda não existir. O ensaio cobre falhas funcionais na saída do gerador. A avaliação independente da fonte de aleatoriedade, o ensaio no ambiente candidato e a decisão do laboratório continuam pendentes.
