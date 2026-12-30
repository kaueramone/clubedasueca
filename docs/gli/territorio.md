# Confirmação experimental de território

**O controlo territorial do produto continua pendente.** Esta experiência apoia a revisão das secções 4.2 e 4.3 e do apêndice C da GLI-19. A [configuração experimental](../../tests/fixtures/gli-territory.sql) existe apenas nos testes. Não foi instalada qualquer migração para o produto. A admissão normal do beta continua a usar os controlos existentes, incluindo a declaração do jogador.

Em 29 de dezembro de 2026 às 22h19 UTC, a [prova](evidencias/continuidade/territorio.json) passou num PostgreSQL 17.12 descartável com cinco contas sintéticas. Para repetir, executar `node tests/gli-territory.cjs` com os binários PostgreSQL 17 disponíveis em `PG_BIN`, no `PATH` ou através do pacote portátil suportado pelo [instalador local](../../tests/isolated-postgres.cjs). O [programa](../../tests/gli-territory.cjs) cria os papéis experimentais na base temporária e imprime apenas métricas agregadas.

## Decisões verificadas

Todas as contas declararam Moçambique e aceitaram os termos da demonstração. O pedido experimental também incluía uma indicação sintética de território verificado. Nenhum desses dados bastou para a admissão. A experiência separou os papéis de emissão da sessão, resposta do verificador e pedido de lugar. A confirmação tinha de estar associada à conta, à sessão activa e ao último pedido dessa sessão.

| Resultado da admissão experimental | Pedidos |
| --- | ---: |
| Sem confirmação pedida para a sessão actual | 3 |
| Confirmação pendente | 3 |
| Sessão ausente, de outra conta ou substituída | 3 |
| Fora do território do ensaio | 3 |
| Serviço indisponível | 2 |
| Prazo ultrapassado | 3 |
| Moçambique confirmado dentro do prazo | 3 |

As 17 recusas deixaram intactos os saldos, movimentos, mesas e lugares comparados. As três autorizações corresponderam a duas entradas e uma repetição na mesma mesa, com dois débitos. O controlo separado permitiu a uma conta normal entrar pela RPC do beta sem confirmação experimental. Incluindo os três anfitriões e esse controlo, houve seis débitos e seis devoluções. Todas as contas recuperaram o saldo inicial.

## Sessões, espera e revalidação

- Uma entrada da sessão antiga ficou bloqueada enquanto o emissor transferia a sessão. Depois da transferência, a tentativa foi recusada. Uma confirmação enviada para a sessão substituída também foi recusada.
- Pedir nova confirmação invalidou a autorização anterior. O serviço não conseguiu alterar uma resposta já gravada. De duas respostas simultâneas à mesma consulta, só uma foi aceite. Sem resposta, com indisponibilidade ou com indicação de outro país, não houve entrada.
- Para tornar o ensaio curto, cada pedido dispunha de quatro segundos para obter resposta e uma resposta positiva valia quatro segundos a partir da confirmação. Estes intervalos são parâmetros experimentais. Duas entradas foram observadas em espera no PostgreSQL quando ainda faltavam 3,895 s para a primeira expiração. Uma aguardava pela carteira e a outra pela mesa. Depois de libertar os bloqueios, o servidor voltou a consultar o relógio e recusou ambas. Um terceiro pedido ficou sem resposta e a confirmação posterior ao prazo foi rejeitada.

## Privacidade e limites

Os três papéis experimentais não conseguiram ler ou apagar directamente as tabelas de sessões, verificações e decisões. O jogador não pôde emitir uma sessão, escrever uma decisão ou invocar a função de resposta do verificador. A base temporária guardou referências sintéticas, instantes, estado e motivo da decisão. Um país exterior foi reduzido à categoria `outside`. Não foram recolhidos coordenadas, endereços de rede dos jogadores, identificadores de dispositivos ou dados de localização reais.

A independência foi simulada por permissões SQL dentro do mesmo PostgreSQL. Os dados da sessão foram preparados pelo teste. Faltam um fornecedor independente, autenticação da origem dos resultados, validação em dispositivos reais, precisão territorial e fronteiras, detecção de manipulação, política de retenção e auditoria operacional. A experiência só protege o caminho experimental de entrada directa. Não abrange a criação de mesas, convites, propostas, créditos adicionais, verificação periódica durante partidas nem regras para falha territorial com jogo em curso. A cobertura e os prazos exigem decisão do operador e revisão do laboratório.
