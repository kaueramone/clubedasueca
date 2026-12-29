# Homologação móvel com 25 mesas

**Clube da Sueca · 29 de dezembro de 2026 · Supabase isolado em WSL · Créditos fictícios**

> **Arquivo das duas primeiras horas.** A [investigação e nova prova](entregas-realtime.md) documentam a abertura corrigida, o controlo por destinatário e a recolha mais recente. Os resultados seguintes referem-se à versão anterior.

**Decisão interna · manter em demonstração.** Em duas provas de uma hora com 25 mesas por série, o serviço concluiu 300 partidas e 12 000 jogadas. Recuperou as 300 interrupções programadas e a mensagem de chat em falta em cada uma. A segunda hora falhou a verificação de notificações de mesa por um aviso a mais. O ensaio adicional confirmou as 3 975 entregas previstas. A origem do aviso excedente continua por esclarecer.

| Prova local | Partidas | Jogadas | Retomas | Pico de mensagens WebSocket/s | Resultado |
| --- | ---: | ---: | ---: | ---: | --- |
| [Piloto](evidencias/movel-pilot.json) | 5 | 200 | 5 | 65 | Passou |
| [Primeira hora](evidencias/movel-hour.json) | 150 | 6 000 | 150 | 85 | Passou |
| [Cortes sobrepostos](evidencias/movel-recheck.json) | 25 | 1 000 | 25 | 74 | Passou |
| [Chromium com toque](evidencias/navegacao-movel.json) | 1 | 40 | 1 | — | Passou |
| [Turno expirado](evidencias/movel-prazo.json) | 1 | 40 | — | — | Passou |
| [Segunda hora](evidencias/movel-final-falha.json) | 150 | 6 000 | 150 | 71 | 23 851 notificações para 23 850 previstas |
| [Conferência por turno e lugar](evidencias/movel-entregas.json) | 25 | 1 000 | 25 | 73 | Passou |

A [reconciliação em leitura consistente](evidencias/movel-reconciliacao.json) reconstruiu **357 partidas, 3 570 vazas, 14 280 jogadas, 7 empates e 1 428 recibos**. As 140 carteiras continham 11 168 créditos. Os 2 832 de comissão simulada completam os 14 000 iniciais. Houve 101 cancelamentos com 101 devoluções e diferença zero. Ficaram zero mesas em aberto. Foram verificados 2 498 movimentos e reconstruídas as partidas com a função de histórico da aplicação. Ver [duas reconstruções detalhadas](evidencias/partidas-moveis.json) e o [verificador](../../tests/local-reconciliation.cjs). O histórico por si só não comprova a distribuição inicial completa das mãos.

A [medição no fecho](evidencias/relogio-fecho.json) registou o WSL 0,002 ms atrás do Windows, face a cerca de 108 segundos de avanço antes do ajuste. No fim, o catálogo coincidiu com o da última versão instalada. A instância foi encerrada e verificou-se a remoção dos seus contentores, volumes, rede, directório temporário e credenciais sintéticas. A [recolha](evidencias/movel/manifesto.json) identifica a amostra de 1 000 baralhos, 415 ficheiros e 33 provas. Os ficheiros inventariados incluem alterações locais sem commit.

## O que falta para a GLI

1. **Entrega de avisos.** Ver a [investigação posterior](entregas-realtime.md) com identificação de cada turno por lugar. Exigir ausência de omissões e repetições sem explicação, incluindo abertura, retoma e fecho da mesa. As provas existentes permitem verificar os efeitos persistidos, mas não reconstruir o aviso excedente.
2. **Tempo e continuidade.** Demonstrar sincronização UTC independente e alarmes após reinício, medir o agendador real e comprovar restauro integral e recuperação de toda a infraestrutura.
3. **Operação e âmbito.** Acordar com o laboratório e a IGJ o enquadramento, a edição aplicável, as regras de ausência, suspensão, anulação e compensação. Completar identidade, território, avaliação independente de segurança e do gerador, testes físicos e custódia da versão. [Matriz de preparação](matriz.md) e [procedimento de submissão](submissao.md).

## Versões ensaiadas

A [primeira prova prolongada](evidencias/movel-hour.json) completou seis séries de 25 mesas com 140 sessões. Em 60 minutos e 40 segundos de actividade e fecho, as 150 partidas terminaram com 120 pontos cada, 6 000 cartas jogadas manualmente e 600 recibos. Todos os cortes programados recuperaram a mão e o chat. Não se observaram desconexões imprevistas, mensagens duplicadas ou mãos de terceiros nas vistas verificadas. A aplicação permanece em demonstração. Nenhum projecto alojado foi criado, alterado ou usado para a carga.

**Há duas versões da base nesta prova.** A primeira hora foi medida com a validação do turno e o relógio do WSL corrigidos. Uma espera por bloqueio ainda podia encurtar o turno seguinte. A correcção adicional passou no [ensaio de bloqueios](evidencias/movel-bloqueios.json) e foi instalada antes da carga de sete minutos. A [segunda hora](evidencias/movel-final-falha.json) completou outras 150 partidas na versão final. **Falhou a contagem de notificações de mesa** por um evento excedente, sem jogada ou liquidação adicional na base. Esta execução conserva o resultado de falha.

## Primeira hora de jogo

A execução começou às 18h01m51s e terminou às 19h03m25s segundo o Windows em UTC. Incluindo o arranque das ligações, demorou 61 min e 34 s. O programa iniciou uma mesa a cada 1,75 s e programou uma jogada a cada 14,8 s por mesa. Houve 25 mesas activas em 222 das 240 observações de 15 segundos. Nas restantes decorreram a entrada inicial e as mudanças de série.

| Verificação | Observado |
| --- | ---: |
| Contas e máximo de WebSockets simultâneos | 140 |
| Novas ligações incluindo retomas | 290 |
| Renovações de sessão durante o jogo | 140 |
| Vistas privadas comparadas | 24 600 |
| Consultas gerais do lobby e pesquisas por nome | 9 057 e 4 529 |
| Actualizações de presença | 8 833 |
| Eventos de jogada recebidos em directo | 23 850 de 23 850 esperados |
| Mensagens da mesa, privadas e da comunidade | 1 616, 371 e 159 |
| Entregas directas na mesa | 6 314 |
| Mensagens recuperadas por leitura após um corte | 150 de 150 |
| Reenvios de chat com a mesma chave | 150, sem inserção adicional |
| Entregas privadas e comunitárias | 371 e 1 590 |
| Cartas distintas por partida e liquidações | 40 e 150 |
| Débitos e recibos das partidas | 600 de cada |
| Saldo agregado com comissão | 14 000,00 créditos de demonstração |

A triagem incluiu as cinco partidas do [piloto](evidencias/movel-pilot.json) e registou 50 pares de parceiros recorrentes, 100 pares de adversários e 25 grupos repetidos. É o resultado esperado com lugares fixos. Estes indicadores não demonstram conluio. [Procedimento de integridade](integridade.md)

### Tempos da primeira hora

Todos os tempos abaixo estão em milissegundos. O p95 é o tempo dentro do qual terminaram 95% das operações observadas. As 150 jogadas que incluem cortes estão nas linhas de recuperação e foram excluídas das duas linhas que exigem ligação contínua das quatro vistas.

| Medição | Amostras | Mediana | p95 | p99 | Máximo |
| --- | ---: | ---: | ---: | ---: | ---: |
| Envio da carta até confirmação | 6 000 | 188 | 481 | 610 | 965 |
| Envio da carta até obter as quatro vistas | 5 850 | 838 | 1 102 | 1 474 | 4 072 |
| Confirmação até obter as quatro vistas | 5 850 | 601 | 783 | 1 070 | 3 217 |
| Início da reconexão até recuperar a mesa e a mensagem | 150 | 996 | 1 873 | 2 089 | 2 133 |
| Corte e recuperação, incluindo a espera sem ligação | 150 | 4 839 | 6 208 | 6 465 | 6 643 |
| Chat de mesa até aos participantes ligados | 1 616 | 400 | 652 | 1 142 | 2 795 |
| Chat privado até ao destinatário | 371 | 316 | 502 | 714 | 3 160 |
| Chat comunitário até aos dez subscritores | 159 | 452 | 717 | 935 | 1 631 |
| Listagem e procura, incluindo leitura inicial | 13 587 | 187 | 466 | 513 | 857 |
| Desvio absoluto entre PostgreSQL e Windows | 242 | 1 | 1,5 | 1,5 | 2 |

O p95 de 783 ms desde a confirmação ficou abaixo da meta interna de 1,5 s. Algumas actualizações ultrapassaram três segundos. Os tempos medem a recuperação dos dados pelos clientes de carga. Não medem desenho no ecrã nem a demora de uma ligação comercial.

### Limites utilizados

| Indicador | Máximo na primeira hora | Referência de ensaio Free |
| --- | ---: | ---: |
| Ligações WebSocket simultâneas | 140 | 200 |
| Mensagens WebSocket por segundo nos dois sentidos | 85 | 100 |
| Entradas em canais por segundo | 20 | 100 |

O contador local registou 91 581 mensagens WebSocket de protocolo nos dois sentidos, das quais 68 003 recebidas. Foram observadas 41 906 alterações de PostgreSQL. As janelas de um segundo são móveis e os pedidos são espaçados quando o tráfego sobe. A renovação usa uma conta a cada 2,55 s. Nenhum crédito ou quota de um projecto Supabase alojado foi consumido. Os contadores não reproduzem a facturação, o tráfego mensal, os recursos partilhados ou todos os limites do serviço. As medições não autorizam extrapolação para centenas de mesas. [Referências de Realtime](https://supabase.com/docs/guides/realtime/limits) e [Auth](https://supabase.com/docs/guides/auth/rate-limits)

## Verificações da versão final

- **[Cortes sobrepostos](evidencias/movel-recheck.json).** Foram 25 partidas em 7 min e 10 s de actividade e fecho, com uma interrupção a cada 1,75 s durante a sequência de cortes e até quatro recuperações em curso. 1 000 jogadas, 337 mensagens de chat, 25 mãos e mensagens recuperadas, 100 recibos e 140 renovações de sessão. O p95 desde a reconexão até recuperar a mesa e a mensagem foi 1 840 ms. Máximos de 140 ligações, 74 mensagens/s e 19 entradas em canais/s.
- **[Interface móvel](evidencias/navegacao-movel.json).** Quatro contextos Chromium 147 com toque, ecrãs de 360 × 800, 390 × 844, 430 × 932 e 844 × 390, latência configurada de 140 ms, 375 000 bytes/s na recepção e 100 000 no envio. O navegador verificou 182 vistas de mãos. A interrupção à terceira carta recuperou a vista em 398 ms, com a mesma mão e as mensagens por ordem. O teste confirmou as dez vazas, o resultado e as 40 cartas no histórico de cada conta. As 40 leituras do contador divergiram no máximo 1 s. O Next.js 16.5.3 foi compilado em pasta temporária, com fontes de sistema, ligações limitadas ao computador e uma chave anónima local em memória.
- **[Prazo real](evidencias/movel-prazo.json).** Depois de 30 155 ms sem pedidos de jogador, a carta tardia foi recusada. Dois trabalhadores accionados pelo teste produziram uma só jogada automática, 225 ms depois do limite. Houve 39 jogadas manuais e quatro recibos. Em 41 amostras HTTP o desvio estimado ficou entre 0 e 5 ms, com até 16 ms de ida e volta. O teste não valida o agendamento de produção.
- **[Privacidade e privilégios](evidencias/movel-privacidade.json).** O diagnóstico local efectuou 20 verificações. A conta externa à conversa não recebeu mensagens nem saldo. O proprietário recebeu o débito e o reembolso. Três funções de servidor foram recusadas a um jogador. O crédito sem documento foi recusado. A integração completa de identidade continua pendente.
- **[Restauro isolado](evidencias/movel-restauro.json).** Antes da última migração, a transferência de 13 tabelas seleccionadas entre instâncias nativas de PostgreSQL validou em 11,4 s as quatro mãos, saldos e prazo após a sexta carta. As 34 cartas restantes completaram a partida. O cenário voltou a passar após a alteração do relógio. O ensaio cobre dados seleccionados e esquema reconstruído, sem cópia integral de serviços, armazenamento ou restauro em produção.

## Segunda hora e investigação do desvio

Na segunda hora foram reutilizadas as 140 contas. Quem não tinha 60 créditos fictícios para garantir seis entradas trocou de lugar com anfitriões da lista de espera, sem crédito adicional. Foram registadas 6 000 jogadas, 24 600 vistas, 150 recuperações de mãos e de mensagens, 140 renovações de sessão e 2 146 mensagens de chat. O máximo de 140 ligações, 71 mensagens/s e 19 entradas em canais/s ficou dentro do orçamento escolhido.

O teste esperava 6 000 × 4 − 150 = **23 850** notificações de jogada e registou **23 851**. A [verificação falhou](evidencias/movel-final-falha.json) após a última partida, antes de emitir as distribuições de latência. Os contadores transcritos de stderr não incluem percentis. O contador de duplicados desse ensaio cobria apenas chat. O desvio de uma unidade no total também não exclui que uma entrega em falta tenha sido compensada por outras repetidas. O registo disponível não permite distinguir uma entrega atrasada da distribuição de cartas, uma actualização recebida no regresso ou uma repetição de jogada.

O teste interrompeu o fecho normal das 20 mesas em espera. Cada anfitrião sintético cancelou a sua mesa pela RPC autorizada. A [conferência posterior](evidencias/movel-conferencia.json) reconstruiu 332 partidas e 1 328 recibos sem discrepâncias, incluindo as duas horas, o piloto, a primeira repetição curta, o navegador e o teste de expiração. Não houve nova jogada, débito ou liquidação correspondente ao evento excedente.

A [verificação por turno](../../tests/mobile-delivery.cjs) passou a comparar notificações de cada lugar com o estado autorizado da respectiva jogada. Distingue a abertura da mesa, o turno perdido durante a interrupção, entregas válidas, em falta, repetidas e sem correspondência. Uma entrega repetida não compensa outra em falta. A [interface](../../src/features/game/table-refresh.ts) volta a consultar o estado ao receber um aviso e não aplica a carta contida no aviso. Uma repetição sintética de eventos com uma omissão confirmou que o verificador detecta ambos os casos.

A [repetição instrumentada](evidencias/movel-entregas.json) completou mais 1 000 jogadas em 25 mesas com 25 cortes e até quatro recuperações em curso. Das 4 000 entregas possíveis, 25 estavam fora de rede de propósito. O teste confirmou as 3 975 restantes pelo turno e pelo destinatário, sem omissões, repetições ou entregas sem correspondência. A prova de sete minutos não esclarece retroactivamente o excesso da segunda hora. O comando `npm run gli:mobile` verifica os números do arquivo e mantém o aviso explícito.

## Como ler as provas

O [simulador](../../tests/mobile-soak.cjs) usa a SDK do Supabase com Auth, PostgREST, WebSocket e PostgreSQL efectivamente em execução em 127.0.0.1. As credenciais são sintéticas. São 100 pessoas sentadas em grupos fixos de quatro, 20 anfitriões com uma mesa em espera cada e 20 pessoas a procurar mesa. A entrada é gradual. No início e nas transições há menos de 25 mesas em jogo. A cada 15 s o ensaio regista sessões, partidas, envios e uma comparação do relógio. O motor da carga usa Node. A interface Next.js foi ensaiada à parte.

O [transporte simulado](../../tests/mobile-network.cjs) acrescenta por sentido 55–105 ms a 112 clientes e 155–260 ms a 28 clientes. Em 1% das amostras acrescenta ainda 90–180 ms ou 180–360 ms, respectivamente. Há filas independentes que mantêm a ordem dos eventos WebSocket. A designação 3G/4G identifica perfis sintéticos. Não se mediram antenas, mudanças de célula, operadores ou cobertura real.

Em cada partida interrompe-se uma ligação **fora da vez desse jogador** durante 3 a 4,5 s programados. Enquanto está desligado, outro jogador envia uma mensagem, repete o mesmo identificador de envio e joga uma carta. Os três restantes recebem os eventos. O jogador que regressa abre novo WebSocket, volta a subscrever os canais e recupera por HTTP a mensagem e a vista privada. As quatro leituras têm de concordar no estado comum e no número de cartas. Apenas o dono recebe a sua mão. O teste de [perda da resposta após confirmação](repeticao-movel.md) cobre separadamente o jogador que enviou a própria carta.

No chat privado há dez participantes com filtros de destinatário. Os outros dez visitantes do lobby vêem o chat comunitário. A conversa da mesa usa a RPC de envio. O ensaio mede a entrega de eventos e leituras autorizadas. Não cobre 140 pessoas ligadas de uma só vez ao chat global. A [recuperação do saldo e das conversas](entrega-movel.md) tem ainda testes específicos com avisos em falta e respostas fora de ordem.

### Relógios e controlo de versão

O [primeiro ajuste](evidencias/relogio-hiperv.json) não se manteve. O relógio de WSL passou de cerca de 108 s para 110 s à frente do Windows com a sincronização concorrente activa. Com a autorização para alinhar o convidado com o Windows, foi suspenso o `systemd-timesyncd` desta sessão Ubuntu, usada a referência PTP `/dev/ptp_hyperv` e seleccionada a fonte `hyperv_clocksource_tsc_page`. A [medição após estabilização](evidencias/relogio-ajustado.json) registou +0,003 ms. O ajuste afectou todo o WSL, incluindo os serviços que partilham a máquina. Não foram alterados o relógio do Windows, o arranque ou a configuração persistente do NTP.

O [diagnóstico](../../tests/wsl-clock.cjs) compara a mediana de 11 pares de leituras. A prova de carga compara em separado o PostgreSQL com o processo no Windows. Conserva a consulta de menor ida e volta entre cinco e estima o desvio no ponto médio. A precisão está limitada pelos milissegundos do processo e pela assimetria de rede. A tolerância de interrupção de 1 s é uma escolha interna. O alinhamento local não comprova exactidão UTC independente nem persistência após reiniciar. Antes de repetir, usar `npm run local:clock`. A opção manual `node tests/wsl-clock.cjs --sync` altera o convidado inteiro e só deve ser usada em janela coordenada com os responsáveis dos serviços partilhados, fora de partidas activas.

O piloto antecedeu a validação do turno. Na primeira prova de uma hora o [catálogo](evidencias/catalogo-hora.json) já incluía os [convites com prazo no servidor](../../supabase/migrations/20261229174800_invite_deadlines.sql) e a [assinatura com quatro argumentos](../../supabase/migrations/20261229175804_expected_turn.sql). O servidor recusa pedidos de outro turno mesmo quando a carta continua legal. A alteração de assinatura exige actualizar aplicação e base em conjunto e recarregar clientes antigos. A [correcção do tempo após bloqueio](../../supabase/migrations/20261229181100_turn_clock_after_locks.sql) foi aplicada depois da primeira hora, com todas as mesas fechadas. O [catálogo final](evidencias/catalogo-final.json) é o da carga de sete minutos, do navegador e da última hora. Os [testes de prazos](relogio-cliente.md) descrevem a causa e o teste real de cinco minutos. O manifesto corresponde aos ficheiros finais. O gerador recebeu a verificação de entregas por turno após a segunda hora. Os dois relatórios assinalados como transcrições foram preservados a partir da saída de consola.

## Repetir numa máquina isolada

Usar os [pré-requisitos locais](homologacao-local.md#reprodução-local), com Node 24, as dependências já disponíveis, WSL Ubuntu 24.04, Docker, CLI e imagens em cache. O arranque pode tentar obter os binários públicos em falta. Preparar previamente esses recursos quando a máquina não tiver rede. Não carregar ficheiros de ambiente da aplicação. Os ensaios PostgreSQL nativos usam a [configuração local](../multiplayer-capacidade.md). A base deve começar vazia.

```powershell
npm test
npm run test:db
npm run test:mobile
npm run test:deadlines
npm run local:clock
npm run local:start
# Definir $env:SUECA_LOCAL_DIR com o caminho impresso no arranque.
npm run local:prepare
npm run local:pilot
npm run local:hour
npm run local:recheck
npm run local:catalog
npm run local:controls
$env:SUECA_BROWSER_MOBILE = '1'
npm run local:browser
npm run local:deadline
npm run local:recall
npm run local:final
npm run local:recheck
npm run local:reconcile
npm run local:clock
npm run local:evidence -- 1000
npm run local:stop
```

Executar cada passo só depois do sucesso do anterior. Iniciar a carga pouco depois de preparar as sessões, para que a rotação anteceda o vencimento. O instalador actual inclui ainda a correcção da abertura. Os dois ensaios de uma hora de uma nova execução usarão a versão final. O cenário `local:final` exige saldo para mais seis partidas por jogador e pode trocar até 20 deles com anfitriões em espera. Se a distribuição de resultados não permitir a troca, usar uma nova instância local vazia para repetir o cenário, preservando as provas anteriores. Não retirar as correcções para recriar uma versão antiga. Em caso de falha, interromper a sequência. Confirmar as mesas abertas e as causas antes de reutilizar as sessões. Encerrar a instância identificada depois de preservar apenas os resultados necessários.

A [verificação de coerência](../../scripts/check-local-mobile.cjs) da execução arquivada corre sem rede com `npm run gli:mobile`. O [manifesto desta fase](evidencias/movel/manifesto.json) requer os ficheiros originais da versão anterior. Para conferir a versão actual, seguir o [novo procedimento](entregas-realtime.md). Para uma repetição, guardar os JSON de cada cenário numa pasta própria, recolher o respectivo inventário e identificar as versões utilizadas. Os resumos SHA-256 detectam divergências em relação ao material recolhido. A aprovação, a assinatura e a custódia independente da versão continuam pendentes.
