# Notificações de mesa e recuperação após interrupção

Clube da Sueca · 29 de dezembro de 2026 · Supabase local · demonstração com créditos fictícios

> Esta execução é anterior à [revisão de continuidade e acesso](continuidade.md). O manifesto desta página corresponde aos ficheiros originais da prova de uma hora.

**A nova hora passou.** Confirmadas 23 850 de 23 850 entregas aos jogadores ligados, sem repetições ou omissões, com 150 recuperações de mão e chat. A abertura que emitia dois estados foi reproduzida e corrigida. O registo histórico é insuficiente para atribuir o aviso excedente daquela execução. A publicação e a certificação permanecem pendentes.

[Resultado da hora](evidencias/entregas/hora.json) · [Reconciliação](evidencias/entregas/reconciliacao.json) · [Manifesto](evidencias/entregas/amostra/manifesto.json) · [Pendências](matriz.md)

## O que produzia o aviso adicional

A [hora que falhou](evidencias/movel-final-falha.json) contou 23 851 avisos para 23 850 previstos. Só existe o agregado. Não é possível determinar qual o aviso original, identificar o lugar ou excluir uma combinação de repetições e omissões. A falha ficou preservada no [arquivo anterior](homologacao-movel.md).

Reconstituímos o [catálogo anterior](evidencias/entregas/catalogo-anterior.json), com o mesmo SHA-256 do [catálogo daquela execução](evidencias/catalogo-final.json). Um cliente subscrito desde a sala de espera observou a entrada do quarto jogador e todas as cartas. Estes ensaios isolam a abertura porque a carga prolongada subscreve os jogadores **depois** da distribuição.

| Observação no servidor local | Avisos na abertura | Avisos de jogada | Total |
|---|---:|---:|---:|
| [Primeiro arranque a frio](evidencias/entregas/abertura-frio.json) | 0 | 40 | 40, falha |
| [Antes da correcção, serviço preparado](evidencias/entregas/abertura-antes.json) | 2 | 40 | 42 |
| [Antes, com entrega de chat confirmada](evidencias/entregas/abertura-marcador.json) | 2 | 40 | 42 |
| [Após a migração](evidencias/entregas/abertura-depois.json) | 1 | 40 | 41 |
| [Repetição após uma hora de carga](evidencias/entregas/filtro.json) | 1 | 40 | 41 |

O quarto ingresso mudava a partida para `playing` ainda no turno 0, sem trunfo. A distribuição escrevia novamente na mesma linha, agora com trunfo e turno 1. Os avisos tinham o mesmo instante de confirmação e conteúdos diferentes. A [migração](../../supabase/migrations/20261229204000_single_game_start.sql) passa a escrever o estado em jogo uma única vez, depois de distribuir as quatro mãos, na mesma transacção do débito. Cada partida dirigida teve quatro débitos, 40 jogadas, uma liquidação e quatro recibos. O [teste da base](../../tests/database-security.cjs) cobre ainda a reversão da quarta entrada se a distribuição falhar.

O [catálogo instalado](evidencias/entregas/catalogo-instalado.json) difere apenas nas definições de `private.process_join_game` e `public.deal_cards_for_game` entre os elementos inventariados. As assinaturas, permissões e políticas comparadas mantiveram-se. A migração só foi aplicada à instância local descartável.

**Limite do arranque a frio.** A confirmação de subscrição e uma espera fixa de 1,2 s foram insuficientes no primeiro ensaio. A [prova dirigida](../../tests/local-opening.cjs) passou a confirmar a recepção de uma mensagem de teste ainda em espera. Esse marcador é exclusivo do ensaio. A aplicação mantém a leitura ao subscrever, a recuperação periódica e a nova consulta ao regressar à mesa. É preciso repetir a abertura a frio em ambiente equivalente.

A [interface](../../src/features/game/table-refresh.ts) ignora apenas uma repetição consecutiva idêntica de um aviso completo de jogo activo na mesma subscrição. Um aviso diferente, incompleto ou final mantém a consulta. O estado vem sempre da leitura autorizada. Na repetição, o classificador pediu 41 actualizações para os 41 avisos reais, suprimiu as 40 cópias sintéticas de turnos activos e voltou a verificar a cópia terminal. As cópias foram injectadas só no classificador. A contagem da rede é independente deste filtro.

## Nova prova de uma hora

O [piloto](evidencias/entregas/piloto.json) confirmou 795 entregas em cinco partidas. A [execução prolongada](evidencias/entregas/hora.json) decorreu das 20h49m31s às 21h51m05s UTC. O cenário programou 60 minutos. O contador desde o início da carga até ao fim da verificação e fecho das mesas registou 60 min 40 s. Houve seis séries de 25 mesas, com partidas desfasadas. Das 240 leituras espaçadas por 15 s, 222 mostraram 25 partidas simultâneas. As restantes incluem aberturas e fechos.

| Indicador | Resultado |
|---|---:|
| Contas sintéticas | 100 a jogar, 20 à espera, 20 em procura |
| Partidas completas e jogadas manuais | 150 e 6 000 |
| Leituras das quatro vistas, incluindo abertura | 24 600 |
| Avisos esperados e observados | 23 850 de 23 850 |
| Omissões, repetições, avisos sem correspondência | 0, 0, 0 |
| Recuperações da mão e do chat | 150 de 150 |
| Renovações de sessão | 140 de 140 |
| Mensagens enviadas | 1 616 de mesa, 371 privadas, 159 comunitárias |
| Listagens e pesquisas | 9 057 e 4 529 |
| Débitos e recibos das partidas | 600 e 600 |
| Ligações WebSocket simultâneas | 140 de 200 |
| Pico de mensagens WebSocket por segundo | 74 de 100 |
| Pico de entradas em canais por segundo | 19 de 100 |

O [gerador](../../tests/mobile-soak.cjs) comparou os 23 850 eventos de alteração da mesa recebidos na rede com os avisos do cliente. Para cada um dos 600 lugares nas seis séries, o [verificador](../../tests/mobile-delivery.cjs) cruzou estado, vaza, turno e instante com precisão de microssegundos. Registou separadamente a abertura e a retoma. Em cada partida três lugares receberam 40 avisos e um recebeu 39, pois estava desligado durante uma jogada. Assim, 6 000 × 4 − 150 = 23 850. O ficheiro conserva contagens por lugar e excepções, sem identificadores de contas nem o conteúdo das mãos.

A [simulação](../../tests/mobile-network.cjs) introduziu atrasos e variação por sentido para 112 perfis 4G e 28 perfis 3G. As interrupções de 3 a 4,5 s atingiram um jogador de cada partida. Cada um recuperou por consulta a mensagem enviada durante a ausência. Os 150 reenvios com o mesmo identificador não duplicaram a mensagem. O chat comunitário teve dez subscritores. A hora teve no máximo uma reconexão em curso. A [prova curta anterior](evidencias/movel-entregas.json) cobriu reconexões sobrepostas.

| Intervalo medido | Amostras | Mediana | p95 | Máximo |
|---|---:|---:|---:|---:|
| Confirmação até às quatro vistas actualizadas | 5 850 | 593 ms | 750 ms | 1 348 ms |
| Envio da carta até às quatro vistas actualizadas | 5 850 | 826 ms | 1 033 ms | 1 663 ms |
| Início da reconexão até à mesa recuperada | 150 | 998 ms | 1 903 ms | 2 163 ms |
| Interrupção completa, incluindo a recuperação | 150 | 4 921 ms | 6 301 ms | 6 664 ms |

As duas primeiras linhas excluem as 150 jogadas feitas durante um corte. Medem a recepção dos dados pelos clientes de teste. A apresentação no ecrã é verificada em separado. O p95 desde a confirmação ficou abaixo da meta interna de 1,5 s. A [monitorização simultânea](monitorizacao-hora.md) registou 248 observações PTP e 240 da base, sem alarmes. O maior desvio observado entre PostgreSQL e Windows foi 2 ms.

Os picos usam janelas móveis de um segundo e o orçamento de referência do [Realtime no plano Free](https://supabase.com/docs/guides/realtime/limits). A carga correu só em loopback, com Supabase local e créditos fictícios. A medição não caracteriza a facturação mensal, a cobertura das operadoras, uma queda simultânea de todos os clientes ou a capacidade do serviço alojado.

## Continuidade, privacidade e conferência das partidas

**Reinício da aplicação.** No [ensaio local](evidencias/entregas/reinicio.json), o processo Next.js criado para o teste foi terminado à força. Confirmámos a indisponibilidade com duas recusas de ligação. Durante 31 009 ms o turno venceu sem alteração das quatro mãos. A aplicação voltou a responder no mesmo endereço em 840 ms. Antes e depois do reinício, dois pedidos sem autorização receberam HTTP 401. O servidor rejeitou a jogada tardia. De dois pedidos autorizados simultâneos a `POST /api/games/tick`, um processou o turno e o outro não processou nenhum. O reenvio também processou zero. A carta automática foi registada 1 997 ms após o prazo. Seguiram-se 39 jogadas manuais e quatro recibos. O teste accionou o processamento manualmente. A base permaneceu ligada e o agendador real continua por validar.

**Interface.** A [partida em quatro contextos Chromium](evidencias/entregas/navegador.json) usou ecrãs de 360 × 800, 390 × 844, 430 × 932 e 844 × 390, toque e latência simulada de 140 ms. Os quatro viram as mesmas dez vazas e o mesmo histórico de 40 cartas. Houve 184 verificações de visibilidade das mãos. O cronómetro divergiu no máximo um segundo em 40 amostras. Após a terceira jogada, a sessão desligada recuperou a mão em 416 ms e as três mensagens ficaram ordenadas, sem duplicação. A compilação local temporária usou fontes do sistema e uma chave anónima só em memória. Os testes não envolveram telemóveis físicos.

**Privacidade.** Os [20 controlos de pré-verificação e os testes de entrega](evidencias/entregas/privacidade.json) registaram um aviso privado para o remetente e um para o destinatário. A terceira conta recebeu zero. Só o proprietário recebeu os dois avisos de saldo. Três funções de servidor foram recusadas a um jogador e não se concederam créditos sem o documento exigido na variante ensaiada. A integração documental completa continua pendente.

**Reconciliação.** A [leitura consistente da base](evidencias/entregas/reconciliacao.json) abrangeu as 150 partidas da hora, cinco do piloto, cinco de abertura, uma do reinício e uma no navegador. Reconstruiu as 162 partidas, 1 620 vazas e 6 480 jogadas, incluindo uma automática. Conferiu 648 recibos, 41 cancelamentos com reembolso em espera e 1 196 movimentos. Não restaram mesas abertas.

| Créditos fictícios | Conferência |
|---|---|
| 14 000 emitidos | 12 680 nas carteiras + 1 320 de taxa |
| 7 050 debitados | 410 de reembolsos em espera + 5 320 pagos na liquidação + 1 320 de taxa |
| Diferença | 0 |

O [segundo cálculo](../../scripts/check-game-record.cjs) verifica os [dois históricos exportados](evidencias/entregas/historico.json) sem chamar o motor do jogo. Reconstrói as mãos a partir das cartas jogadas, verifica ordem, obrigação de assistir ao naipe, trunfo, prazos do primeiro turno automático, vencedor, pontuação e cada recibo. A verificação da base abrange todas as partidas. A verificação externa ao código do jogo cobre apenas estes dois exemplos sintéticos.

**Recolha.** O [manifesto](evidencias/entregas/amostra/manifesto.json) liga a [amostra de 1 000 baralhos](evidencias/entregas/amostra/baralhos.jsonl) da função instalada a 424 ficheiros e 49 provas, incluindo os arquivos anteriores. A conferência valida as permutações e os resumos SHA-256. A avaliação estatística pelo laboratório continua pendente. Após confirmar o catálogo e a recolha, encerrámos a instância e verificámos a remoção dos contentores, volumes, rede, credenciais e directório temporário dedicados.

## Como verificar sem rede

Na raiz da cópia de trabalho, com Node 24 e as dependências locais, executar separadamente os comandos seguintes.

```powershell
npm run gli:deliveries
npm run gli:continuity
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
npm run test:clock-monitor
npm run gli:mobile
```

O [verificador desta execução anterior](../../scripts/check-deliveries.cjs) compara catálogos, entregas por lugar, alertas, recuperação e reconciliação. Os [15 controlos negativos](../../tests/evidence-checks.cjs) testam a detecção de alterações em cópias das provas. O último comando preserva o aviso de falha histórica. A comparação do manifesto requer os mesmos bytes, incluindo fins de linha. A recolha inclui alterações locais sem commit. Faltam uma versão fechada, assinatura e custódia independente.

## Repetir em isolamento

Usar os [pré-requisitos locais](homologacao-local.md#reprodução-local), WSL Ubuntu 24.04, Docker, Node 24, CLI 2.81.3 e imagens disponíveis. O arranque pode descarregar ferramentas públicas em falta. Prepará-las previamente para funcionamento sem rede. Para o navegador, apontar `SUECA_PLAYWRIGHT` para a pasta local de `playwright-core` e `SUECA_CHROMIUM` para o executável compatível. Não carregar os ficheiros de ambiente da aplicação.

```powershell
npm run local:monitor
npm run local:start
# Definir $env:SUECA_LOCAL_DIR com o directório impresso pelo arranque.
npm run local:prepare
npm run local:catalog
npm run local:opening
npm run local:pilot
npm run local:observed-hour
npm run local:opening
npm run local:controls
npm run local:restart
$env:SUECA_BROWSER_MOBILE = '1'
npm run local:browser
npm run local:recall
npm run local:reconcile
npm run local:clock
npm run local:evidence -- 1000
npm run local:stop
```

Iniciar cada caso só após sucesso do anterior e conservar o resultado em pasta nova. Em caso de incidente, preservar a saída sem segredos, investigar as mesas ainda abertas e encerrar a instância dedicada. A preparação já inclui a correcção. Não remover migrações para simular a versão antiga. Uma repetição limpa sem os três jogos anteriores à migração terá menos três partidas. Os verificadores do arquivo conferem a execução documentada. A amostra de uma repetição deve ser associada aos relatórios dessa repetição, sem substituir os originais.

[Decisão de publicação](README.md) · [Matriz de pendências](matriz.md) · [Pré-submissão](submissao.md)
