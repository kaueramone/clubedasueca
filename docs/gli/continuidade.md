# Continuidade e controlo de acesso · revisão local

29 de dezembro de 2026 em UTC · Clube da Sueca · créditos fictícios · Moçambique

**Decisão interna · manter em demonstração.** Os cenários locais desta revisão passaram. A entrega para certificação continua pendente. A [matriz](matriz.md) separa as provas técnicas das decisões e verificações externas.

## O que mudou no produto

| Caso | Alteração e prova |
|---|---|
| Abertura sem aviso | No [primeiro acesso Realtime](evidencias/continuidade/arranque.json) a subscrição confirmou a entrada no canal mas perdeu o aviso de abertura. A [fila de actualização da mesa](../../src/features/game/table-refresh.ts) confirmou a distribuição por leitura em 1 020 ms. Com o [serviço já iniciado](evidencias/continuidade/aquecido.json), um aviso chegou e a mesa ficou pronta em 151 ms. Os dois casos receberam as 40 jogadas. |
| Última vaga e prazo | [Quatro candidatos](lugares.md) geraram um ingresso. O servidor passou a verificar o prazo depois de obter os bloqueios da mesa e da carteira. A rotina de prazos encerrou 202 propostas sem resposta. Duas aceitações atravessaram o prazo durante a espera e não produziram débitos. |
| Pausa e autoexclusão | A [mudança de modo](acesso.md) agora aguarda entradas já autorizadas antes de confirmar a pausa. No sentido inverso quatro pedidos aguardaram a alteração e foram recusados. Três sessões da mesma conta foram impedidas de entrar durante a autoexclusão. |
| Falha no baralho | A [validação da distribuição](baralho.md) recusou 12 casos antes de escrever a primeira mão. Os três lugares anteriores mantiveram-se. O quarto jogador só foi debitado quando a distribuição válida foi confirmada. |
| Denúncia | [Denúncias ligadas à mesa](apoio.md) são validadas pelo servidor. Um administrador activo pode assumir explicitamente o pedido de um responsável bloqueado ou despromovido. A [prova adicional](evidencias/continuidade/resposta.json) confirmou a recusa de dois fechos sem resposta, um inicial e outro após reabertura. O controlo exige uma resposta escrita. A qualidade da fundamentação requer revisão humana. |
| Segundo factor e revogação | Em [instância local separada](evidencias/continuidade/mfa.json) com GoTrue, PostgREST e seis contas sintéticas, dois administradores registaram e confirmaram TOTP. A sessão sem segundo factor não recebeu privilégios. Depois da remoção da função, o mesmo token AAL2 perdeu acesso à conversa de terceiros. O supervisor continuou autorizado. A sessão em si não foi invalidada. |

A abertura passou a ter duas verificações mais rápidas quando o último lugar está livre, após 1 s e mais 2 s, com regresso ao intervalo de 5 s. A consulta é cancelada em segundo plano. O [ensaio](../../tests/local-opening.cjs) utilizou a fila e os temporizadores do cliente, sem mensagem de preparação. A perda inicial do aviso pelo fornecedor continua observável. A recuperação depende da disponibilidade da consulta autorizada. Mantém-se a [investigação do aviso histórico](entregas-realtime.md), cuja origem exacta não pode ser reconstruída.

## Provas de carga, interrupção e recuperação

- A [nova prova de sete minutos](evidencias/continuidade/mesas.json) concentrou os cortes de rede em 25 mesas com 140 sessões. Houve quatro recuperações em simultâneo, 1 000 jogadas, 337 mensagens de chat e 3 975 entregas previstas e confirmadas. Foram 25 recuperações de mãos e de mensagens. O p95 entre confirmação e actualização das quatro vistas foi 786 ms nas 975 jogadas sem corte. Os máximos foram 140 ligações, 72 mensagens e 19 entradas em canais por segundo, dentro do [orçamento de ensaio](homologacao-movel.md). As [provas anteriores de uma hora](entregas-realtime.md) correspondem a outra revisão.
- Quatro [contextos Chromium](evidencias/continuidade/navegador.json) com toque e latência simulada de 140 ms recuperaram o estado após cortes na distribuição, durante a terceira jogada e no resultado final em 844, 414 e 837 ms. O anfitrião desligado não pôde cancelar ou abandonar a mesa através de controlos desactualizados. Houve 187 verificações das mãos, dez vazas por ecrã, quatro recibos, desvio máximo de um segundo no cronómetro e zero erros de página sem tratamento. A impressão digital da compilação temporária cobre 289 ficheiros. Usaram-se fontes do sistema e a chave local em memória.
- O [agendador HTTP local](evidencias/continuidade/agendador.json) fez 31 chamadas periódicas autenticadas com intervalo de dois segundos, sem pedidos do jogador durante a expiração do turno. Processou uma carta automática 108 ms após o prazo. As duas repetições concorrentes não produziram outra jogada. A proposta ignorada expirou com atraso de 21 ms, uma decisão e zero cobranças. São observações individuais. O alojamento e o agendador externo não foram alterados.
- A [prova de bloqueios](evidencias/continuidade/prazos.json) aguardou cinco minutos reais. Uma jogada tardia foi recusada. Dois trabalhadores produziram uma só jogada automática. O convite expirado teve uma só decisão. No [ensaio da última carta](evidencias/continuidade/lugares.json) a interrupção depois da primeira transferência reverteu as alterações nas 12 tabelas verificadas. Duas tentativas de retoma produziram uma liquidação e quatro recibos.
- O [supervisor da hora](evidencias/continuidade/supervisor.json) interrompeu só o processo de leitura local, detectou a ausência da sonda em 30 001 ms, confirmou a escrita do alarme num diário temporário e voltou a ler o estado noutro processo. Duas leituras saudáveis levaram à recuperação. A [leitura final](evidencias/continuidade/relogio.json) apresentou desvio de 0,003 ms face ao Windows. Nem o relógio nem os serviços de sincronização foram alterados nesta revisão.
- A [recuperação física](recuperacao.md) comparou 1 219 ficheiros e recusou uma cópia com alteração induzida. A paragem foi limpa. O restauro local preservou 47 tabelas, permissões, mãos e o prazo. A partida retomou 6,519 s depois do pedido de paragem. Não houve diferença de créditos. O tempo não constitui um compromisso de recuperação.

### Créditos e histórico

A [reconciliação](evidencias/continuidade/reconciliacao.json) do primeiro projecto inclui duas partidas de abertura, a do agendador, 25 de carga e uma do navegador. São 29 partidas, 1 160 jogadas, 290 vazas, 116 recibos, 22 reembolsos em espera e zero mesas abertas. Os 14 000 créditos emitidos correspondem a 13 736 nas carteiras e 264 de taxa. A partida da [prova TOTP](evidencias/continuidade/mfa.json) pertence à segunda instância e conservou os seus 600 créditos.

A [conferência por intervalo UTC](periodo.md) detectou um desvio de um centésimo em duas carteiras que se anulava no total e uma taxa adicional de um centésimo. Os [dois históricos exportados](evidencias/continuidade/historico.json) passaram no cálculo separado das cartas, jogadas, vazas, resultado e recibos.

## Exercícios sem activação no produto

**Suspensão e anulação.** A [simulação numa base nativa descartável](evidencias/continuidade/suspensao.json) usou a [regra experimental](../../tests/fixtures/gli-continuity.sql). Um administrador com AAL2 simulado suspendeu a partida após a primeira carta. As mãos permaneceram inalteradas depois do prazo original. A retoma preservou os 28 796,981 ms que restavam e recusou pedidos com o identificador anterior. Uma nova suspensão exigiu um segundo revisor para anular. Uma falha no segundo reembolso reverteu o primeiro. A repetição da decisão devolveu quatro entradas exactamente uma vez, sem taxa ou prémios. Só os quatro participantes puderam consultar os avisos. A interface sabe interpretar o estado de suspensão versionado. A função de anulação e os avisos desta simulação existem só na base de teste. A desconexão não foi convertida em abandono automático.

**Território.** O [ensaio de território](territorio.md) cobriu 20 decisões com fornecedor simulado. As 17 recusas preservaram os saldos. As três autorizações deram origem a duas entradas distintas. Não se recolheram coordenadas. O beta mantém a autodeclaração e não dispõe de comprovação física da localização.

## Versões e repetição

O [catálogo](evidencias/continuidade/catalogo.json) do primeiro projecto após as cinco migrações coincidiu com o da instalação de raiz na instância TOTP. A primeira abertura e o agendador usaram as duas primeiras migrações. A nova carga incluiu também a transferência de apoio e a pausa. A regra de resposta obrigatória foi acrescentada antes do navegador e dos testes finais de apoio. Os ensaios nativos usam PostgreSQL 17.12 temporário. A amostra do Supabase local usa PostgreSQL 17.6 com pgcrypto 1.3.

O [manifesto da revisão](evidencias/continuidade/amostra/manifesto.json) associa 448 ficheiros e 72 provas à [amostra de 1 000 baralhos](evidencias/continuidade/amostra/baralhos.jsonl). O inventário inclui alterações sem commit. Confere a integridade em relação à cópia guardada. A versão candidata e a custódia independente continuam em aberto.

Com Node 24 e as dependências locais, conferir primeiro os registos guardados sem ligar a base.

```powershell
npm run gli:continuity
npm run gli:deliveries
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
```

O último comando confere a [revisão por WebSockets](websockets.md). Para verificar os 448 ficheiros deste registo, abrir a cópia arquivada da revisão 222200 e indicar `docs/gli/evidencias/continuidade/amostra` nessa cópia.

Para repetir os cenários em PostgreSQL nativo descartável, seguir os [pré-requisitos](submissao.md) e usar `npm run test:continuity`. O ensaio adicional de cinco minutos usa `npm run test:deadlines`. A prova de perda da sonda usa `npm run local:supervisor` em Windows com WSL e PTP do Hyper-V.

Para as duas instâncias em loopback, usar os [pré-requisitos de arranque e Chromium](entregas-realtime.md#repetir-em-isolamento). Executar um passo de cada vez com um projecto vazio. O arranque pode obter a CLI pública e imagens em falta. Não utilizar ficheiros de ambiente de produção. Encerrar cada instância dedicada após preservar as provas, também em caso de falha. Uma nova execução instala as cinco migrações desde o início.

```powershell
npm run local:start
# Definir $env:SUECA_LOCAL_DIR com o caminho impresso.
npm run local:prepare
npm run local:cold
npm run local:cold
npm run local:scheduler
npm run local:recheck
npm run local:controls
$env:SUECA_BROWSER_MOBILE = '1'
$env:SUECA_BROWSER_PHASES = '1'
npm run local:browser
npm run local:recall
npm run local:reconcile
npm run local:catalog
npm run local:clock
npm run local:stop

npm run local:start-mfa
# Actualizar $env:SUECA_LOCAL_DIR com o novo caminho impresso.
node tests/local-supabase.cjs prepare
npm run local:mfa
npm run local:catalog
npm run local:evidence -- 1000
npm run local:stop
```

O segundo projecto precisa apenas do esquema e de seis contas criadas pelo próprio ensaio. A primeira e a segunda invocações de `local:cold` usam o mesmo código sem marcador. A chegada do aviso inicial pode variar. Guardar os relatórios novos em pasta separada. A conferência automática desta revisão compara os resultados arquivados. Depois dos ensaios verificámos a remoção dos dois conjuntos de contentores, volumes, redes, credenciais e directórios temporários. Não houve publicação, alteração no serviço alojado ou utilização de dinheiro real.

[Decisão de publicação](README.md) · [Matriz de requisitos](matriz.md) · [Pré-submissão](submissao.md)
