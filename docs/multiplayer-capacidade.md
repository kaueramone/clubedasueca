# Capacidade do multiplayer

## Supabase local com Auth, PostgREST e Realtime

A [nova prova de 25 mesas](gli/entregas-realtime.md) verifica os avisos por turno e por lugar, as reconexões e o chat activo. A [homologação móvel inicial](gli/homologacao-movel.md) conserva os resultados das duas primeiras horas. A [primeira homologação integrada](gli/homologacao-local.md) inclui 140 ligações Realtime simultâneas e uma partida adicional pela interface em quatro contextos Chromium. Os cenários abaixo são ensaios separados do motor SQL.

## Homologação isolada com 140 contas

Em 29 de dezembro de 2026 foram executados dois cenários independentes em PostgreSQL 17.12 local, com Node 24.22.1, **140 contas fictícias e seis ligações SQL por cenário**. Estes são os valores por defeito para a preparação da homologação no plano gratuito. Cada ensaio cria e remove a sua própria base local. Nenhum utiliza contas reais, um projeto Supabase alojado ou as respetivas quotas. As seis sessões SQL pertencem ao gerador de carga. Os limites de WebSockets, mensagens e clientes em simultâneo têm de ser avaliados separadamente.

### Motor e procura de mesa

O [ensaio do motor](gli/evidencias/free-motor.json), às 17h09m20s UTC, reuniu 100 jogadores em 25 partidas, 20 anfitriões em espera e 20 contas em procura. **Concluiu 25 partidas, com 25 liquidações, 100 recibos e zero falhas inesperadas.** Em cada uma foram jogadas 40 cartas distintas, somando 120 pontos. Das 1 000 jogadas, 975 foram manuais e 25 automáticas. Os saldos, taxas de teste e entradas retidas nas mesas abertas conservaram os 14 000 créditos fictícios iniciais.

A fase mista processou 5 779 chamadas em 3,43 s. A tabela mostra o tempo entre a entrega da operação a um trabalhador e a conclusão da transação. As medições individuais excluem a espera no gerador. Uma rajada completa, incluindo a fila e a atualização das 100 perspetivas, demorou 103,21 ms no p95 e 210,50 ms no máximo.

| Operação | Amostras | Mediana | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Criar mesa | 45 | 16,68 ms | 69,35 ms | 91,81 ms |
| Entrar ou retomar lugar | 76 | 12,58 ms | 32,67 ms | 38,24 ms |
| Jogar carta manualmente | 975 | 4,73 ms | 8,19 ms | 31,21 ms |
| Ler o estado individual da mesa | 4 100 | 2,58 ms | 4,37 ms | 6,45 ms |
| Listar mesas abertas | 400 | 4,20 ms | 6,11 ms | 6,97 ms |
| Procurar por anfitrião | 400 | 3,38 ms | 4,67 ms | 5,55 ms |
| Processar um lote de turnos expirados | 4 | 13,21 ms | 22,81 ms | 22,81 ms |

O teste verifica a paginação durante a preparação, antes das entradas. As 45 mesas abertas ocupam duas páginas de 36 e 9 mesas. O teste confirma a continuidade da página seguinte, a ausência de duplicados e a presença de todas as mesas esperadas. Depois das entradas, as 25 mesas em jogo deixam de aparecer e a pesquisa encontra apenas as 20 mesas restantes. A preparação e as primeiras 100 leituras individuais ficam fora da duração da fase mista.

### Propostas aleatórias

O [ensaio das propostas](gli/evidencias/free-propostas.json), às 17h09m39s UTC, usou 20 anfitriões e 120 candidatos. As 336 chamadas incluíram 120 pedidos de proposta, 24 recusas e 96 tentativas de aceitação enviadas duas vezes com o mesmo identificador. Houve 56 entradas e 40 respostas de indisponibilidade, porque as propostas podiam disputar o mesmo lugar. Cada repetição devolveu a mesma decisão. Os 140 saldos, as 120 propostas, as 120 decisões e os 76 lugares e débitos, incluindo os anfitriões, conferiram sem duplicações. O p95 foi de 18,07 ms para criar uma proposta e 35,47 ms para aceitar, incluindo as repetições. A distribuição das propostas varia entre execuções.

Estes ensaios breves confirmam o comportamento das funções SQL na configuração local. Continuam por medir a capacidade sustentada, o percurso completo através da aplicação e as condições reais do serviço alojado.

## Histórico local de 300 mesas

Em 29 de dezembro de 2026, o motor SQL concluiu 300 partidas de quatro pessoas enquanto outras 300 contas procuravam lugar em 100 mesas abertas. Foram usadas 1 600 contas fictícias ao todo, incluindo os 100 anfitriões. O teste observou 16 sessões PostgreSQL distintas e limitou a 16 as operações simultâneas. Não foram abertos 1 600 navegadores ou WebSockets.

A [medição intermédia](gli/evidencias/capacidade-final.json), concluída às 16h46m28s UTC, registou **71 718 chamadas na fase mista em 47,69 s**, cerca de 1 504 por segundo, sem falhas inesperadas. A [medição anterior](gli/evidencias/capacidade.json), às 16h39m05s UTC, registou 70,33 s e cerca de 1 020 chamadas por segundo para o mesmo volume, também sem falhas inesperadas. Uma primeira execução tinha demorado 72,80 s. O computador era partilhado com outros processos. A variação destes ensaios breves não permite atribuir ganhos às migrações. A capacidade sustentada da plataforma alojada continua por validar.

A [repetição após incluir a hora do servidor nas propostas](gli/evidencias/capacidade-revisao.json), às 16h53m56s UTC, confirmou as 300 partidas, 1 200 recibos e 71 718 chamadas sem erros inesperados. A fase mista durou 60,39 s, cerca de 1 188 chamadas por segundo. O p95 por jogada foi 31,73 ms, por leitura individual 20,11 ms, por pesquisa 20,77 ms e por listagem 31,19 ms. Uma rajada incluindo fila chegou a 2,02 s no p95 e 3,57 s no máximo.

Os valores da tabela abaixo referem-se à medição das 16h46m28s com Node 24.22.1 e PostgreSQL 17.12 em Windows x64. O esquema local incluiu a migração de controlo de presença e chat `20261229162734` e a de propostas aleatórias `20261229164405`. Os ficheiros das três migrações de dezembro, do gerador, da preparação da base e das funções de cliente utilizadas mantiveram os mesmos resumos SHA-256 entre o início e o fim da execução. A medição cobre partidas, consulta de mesas e processamento de turnos. O envio de mensagens e a atualização de presença ficam fora da carga medida.

| Operação | Amostras | Mediana | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Criar mesa | 400 | 44,42 ms | 63,70 ms | 78,83 ms |
| Entrar ou retomar lugar | 901 | 30,39 ms | 60,62 ms | 80,77 ms |
| Jogar carta manualmente | 11 700 | 11,78 ms | 23,13 ms | 159,04 ms |
| Ler o estado individual da mesa | 49 200 | 7,01 ms | 15,14 ms | 22,14 ms |
| Listar a primeira página | 6 000 | 17,30 ms | 24,26 ms | 30,47 ms |
| Procurar por anfitrião | 6 000 | 8,88 ms | 14,78 ms | 19,45 ms |
| Processar um lote de turnos expirados | 18 | 43,92 ms | 51,33 ms | 51,33 ms |

As latências são medidas em Node desde a entrega da operação a um trabalhador até à conclusão da transação. Incluem a troca local com o servidor, a atribuição do papel e as declarações simuladas de identidade. Excluem a espera na fila do gerador. Uma rajada completa, com essa espera e a leitura das quatro perspetivas de cada mesa, levou 1,65 s no p95 e 4,39 s no máximo.

A tabela inclui a preparação de 400 mesas, as 901 entradas e as 1 200 leituras iniciais. Essas chamadas ficam fora do cálculo de operações por segundo. A fase mista cobre 40 rajadas. Em 39 delas, o gerador intercala uma jogada por mesa com uma consulta por conta em procura. Na segunda rajada, adianta a expiração dos turnos, processa os lotes por quatro trabalhadores concorrentes e depois executa as procuras. No fim de cada rajada, todas as contas em jogo recebem o estado autorizado antes da jogada seguinte. As 100 mesas em espera mantêm a mesma ocupação durante essa fase.

### Verificações no cenário de 300 mesas

- As chamadas usam as funções SQL do produto, com o papel `authenticated` por jogador e `service_role` apenas para o processamento automático. O teste usa o PostgreSQL 17.12 nativo, `pgcrypto`, `fsync` e `synchronous_commit` ativos. Os dados de Auth, Storage e publicação são locais e simulados.
- A entrada simultânea e uma repetição da mesma entrada resultaram em uma distribuição por mesa e 1 300 débitos de teste. Foram recusados o quinto jogador, a leitura de uma partida alheia e o acesso anónimo à lista.
- O cliente aplicou `tableFromSnapshot` e escolheu uma carta válida da própria mão com `isValidMove`. Cada perspetiva foi verificada quanto ao número de cartas e à ausência das mãos alheias.
- Cada mesa terminou com 40 cartas distintas e 120 pontos. Houve 11 700 jogadas manuais, 300 automáticas, 300 liquidações e 1 200 recibos. Os saldos, taxas simuladas e entradas ainda retidas totalizaram os 160 000 créditos fictícios iniciais.
- Uma página apresenta 36 mesas e recebe no máximo mais uma para determinar se há página seguinte. A consulta só devolve mesas em espera, montante de entrada, anfitrião, posições e perfis públicos. A pesquisa abrange todas as mesas em espera. A ordenação inclui o identificador para desempatar datas iguais. Com entradas e saídas entre consultas, uma mesa pode deslocar-se para a página vizinha.
- O lobby atualiza a página visível a cada 4–6 s após a resposta anterior e aguarda 250 ms quando a pesquisa muda. Deixou de subscrever todas as alterações de jogadores. A vaga pode desaparecer entre a consulta e a entrada. A confirmação do lugar e o débito continuam sob bloqueio da mesa no servidor.
- Na partida, a atualização do estado e a do chat são independentes. As notificações são agrupadas durante 60 ms, com uma leitura em curso por recurso e uma repetição pendente. Sem notificações, a recuperação ocorre ao fim de 5 s para a mesa e 15 s para o chat. A leitura periódica para quando o separador está oculto. O regresso à página e a recuperação de rede pedem ambos os estados.

## Reprodução

Usar Node 24, as dependências do projeto e PostgreSQL 17 com `uuid-ossp` e `pgcrypto`. Disponibilizar `initdb`, `postgres` e `pg_ctl` em `PATH` ou indicar a pasta dos executáveis em `PG_BIN`. Em Linux, executar como utilizador comum. O ensaio inicia outra instância com senha efémera, acessível apenas em 127.0.0.1. Cria o esquema no diretório temporário e remove a instância ao terminar. Não é necessário configurar uma URL ou usar chaves Supabase.

```sh
npm ci
node tests/multiplayer-sync.cjs
npm run test:db
npm run test:capacity
npm run test:offers
```

O motor aceita, por ordem, o número de mesas ativas, contas em procura, ligações SQL e mesas em espera. Se o quarto argumento for omitido, o gerador calcula um terço das mesas ativas, arredondado para cima, com mínimo de 20. O ensaio de propostas aceita mesas abertas, candidatos e ligações SQL. Os cenários históricos exigem argumentos explícitos.

| Perfil | Motor | Propostas |
| --- | --- | --- |
| 140 contas em cada cenário | `npm run test:capacity -- 25 20 6 20` | `npm run test:offers -- 20 120 6` |
| Histórico local de maior dimensão | `npm run test:capacity -- 300 300 16 100` | `npm run test:offers -- 100 300 16` |

Para guardar o JSON dos valores por defeito, executar `node tests/multiplayer-capacity.cjs > motor-local.json` e `node tests/random-capacity.cjs > propostas-locais.json`. Um erro de execução ou uma divergência dos invariantes termina com código diferente de zero.

No Windows x64, a medição usou os binários portáteis abaixo, instalados fora do projeto. Esta opção dispensa uma instalação global de PostgreSQL.

```powershell
$pg = Join-Path ([System.IO.Path]::GetTempPath()) "sueca-pg17-tools"
npm install --prefix "$pg" --ignore-scripts --no-save --no-audit --no-fund @embedded-postgres/windows-x64@17.12.0-beta.19
$env:PG_BIN = Join-Path $pg "node_modules/@embedded-postgres/windows-x64/native/bin"
npm run test:capacity
npm run test:offers
```

O ficheiro [database-schema.cjs](../tests/database-schema.cjs) identifica a seleção exata de migrações e as adaptações locais. O teste de regressão com PGlite usa uma adaptação de aleatoriedade e uma sessão. O [teste de carga](../tests/multiplayer-capacity.cjs) requer PostgreSQL nativo. O [teste de sincronização](../tests/multiplayer-sync.cjs) usa temporizadores controlados e simula notificações.

## Antes de disponibilizar a centenas de mesas

1. Reconciliar a [variante instalada e os pré-requisitos](gli/README.md) com as migrações locais. Aplicar e testar em pré-produção, por ordem, as migrações `20261229162624_multiplayer_lobby.sql`, `20261229162734_certification_controls.sql` e `20261229164405_random_table_offers.sql` antes de publicar o cliente que chama as novas funções. Validar o agendamento do processamento de turnos e a publicação das alterações das tabelas de jogo.
2. Repetir a carga com os clientes ligados de ponta a ponta. Incluir autenticação real de teste, HTTP, ações Next.js, PostgREST, rede móvel, WebSockets, presenças, chat e entradas e saídas em simultâneo. Medir a latência desde o clique até os quatro clientes concordarem sobre a vez e o resultado. Recolher atrasos da replicação, utilização do conjunto de ligações, erros HTTP, CPU, memória, tráfego e limites do plano contratado.
3. Sustentar a sessão com crescimento gradual e depois simular desconexões, recuperação simultânea, prazos expirados, concorrência pelo último lugar e falha do agendador. Comparar a contabilidade e os recibos com a sequência de ações de cada conta. Parar a subida de carga ao primeiro desvio de privacidade, liquidação ou integridade de turno.
4. Dimensionar as consultas de recuperação. Com 1 200 jogadores visíveis e sem eventos, os temporizadores podem originar cerca de 240 leituras de mesa e 80 de chat por segundo. Com 300 visitantes no lobby, somam-se perto de 60 consultas por segundo em média. Estes valores aritméticos excluem jogadas, notificações, procuras digitadas e reconexões.

## Oferta aleatória de mesa

A migração `20261229164405_random_table_offers.sql` implementa uma proposta opcional de mesa com vaga e entrada compatível com o saldo. A proposta dura 60 segundos e deixa o lugar disponível. Só a aceitação pode desencadear o débito. O servidor volta a verificar a elegibilidade e a disponibilidade e regista a decisão. A escolha manual de mesa e equipa continua disponível.

O [ensaio histórico de propostas](gli/evidencias/propostas.json), reproduzível com `node tests/random-capacity.cjs 100 300 16`, executou 840 chamadas a `random_table` com 300 candidatos, 100 mesas e 16 ligações locais. Houve 193 entradas, 60 recusas e 47 tentativas sem vaga. Cada um dos 240 pedidos de aceitação foi enviado duas vezes com o mesmo identificador. As respostas coincidiram e não houve débitos duplicados. Os 400 saldos conferiram com as 300 propostas, 300 decisões e 293 lugares auditados, incluindo os anfitriões. O p95 foi de 54,82 ms para gerar a proposta e 48,52 ms para responder à aceitação, incluindo repetições. Foram duas rajadas curtas com decisões agrupadas por mesa para provocar concorrência. A distribuição dos resultados varia em cada execução. O teste não mediu expiração ou alterações externas de saldo sob carga, nem a rede e os clientes reais. A certificação depende da avaliação do laboratório.
