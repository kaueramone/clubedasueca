# Mesa de Sueca

## Alterações visíveis

- As 40 cartas usam faces vetoriais com índices nos cantos, símbolos de naipe e figuras distintas. O verso dos adversários só acompanha a contagem pública. O feltro substitui as duas fotografias de fundo, que incluíam tabaco e bebidas.
- A mesa indica a vaza, quem joga e o naipe a seguir. Quando falta esse naipe na mão, explica que qualquer carta serve. O relógio fica junto da mão e fora da zona de anúncios do leitor de ecrã. O trunfo aparece no centro até à primeira jogada. Se o servidor fornecer apenas o naipe, a mesa mostra só esse dado.
- O primeiro toque seleciona e o segundo confirma. Escape desfaz a seleção. Manter Enter premido não confirma a jogada. A seleção expira ao mudar o turno ou a vaza. O som de colocação online só toca após a confirmação da ação.
- As cartas entram pela direção do jogador em 210 ms. A animação respeita a preferência de movimento reduzido e o som pode ser desligado. O resultado de uma mesa online inclui **Comunicar suspeita**, com o identificador da mesa no pedido de apoio.
- O botão **Regras** explica a distribuição, o tempo, a escolha automática e a pontuação. A leitura não suspende o relógio. A faixa da última vaza apresenta as quatro cartas pela ordem de saída, destaca a vencedora e identifica o jogador que ganhou e os pontos. A décima vaza aparece no resultado.

## Paridade entre treino, demonstração e jogo online

A posição 1 abre, a décima carta da distribuição define o trunfo e o jogador dispõe de 30 segundos. No fim do prazo, a carta automática segue o naipe quando possível e minimiza os pontos. Em caso de empate, a ordem dos códigos corresponde a paus, ouros, copas e espadas. No mesmo naipe sai a carta mais baixa.

O treino e a demonstração usam o mesmo motor local. Os três bots jogam por iniciativa própria e o jogador humano ocupa a posição 0. O baralhamento usa Fisher–Yates com bytes de Web Crypto e rejeição de amostras enviesadas. O servidor continua responsável pelas partidas online. A paridade de regras não torna o navegador uma fonte de prova de resultados online.

Ao recarregar, o treino recompõe as mãos e repete as jogadas válidas, conservando o prazo original. A chave local `sueca_training_v2` mantém-se. Uma gravação incompatível com a distribuição ou com o prazo atual inicia uma nova partida de treino. A carteira não é afetada.

Para a mesa online, a migração `20261229171124_completed_trick_snapshot.sql` fornece `previous_trick_cards` juntamente com o estado corrente. A mesa não acrescenta uma leitura por vaza. Se o resumo estiver incompleto ou contiver duplicados, a interface omite-o. O próximo turno fica disponível imediatamente e mantém o prazo do servidor.

## Verificação local

Os testes `node tests/game-rules.cjs` e `node tests/table-state.cjs` passaram. Cobrem 6 240 comparações ordenadas de duas cartas com os quatro trunfos, 40 faces distintas, 1 000 simulações, rejeição de bytes enviesados, falha da fonte aleatória, obrigação de assistir, conservação dos 120 pontos e uma partida determinística com empate 60–60. O verificador do histórico online aceitou dez partidas locais completas, com restauro após cada uma das 400 jogadas. Foram exercitados o prazo, o desempate da carta automática e o resumo da última vaza.

Ensaios em Chromium com Next.js 16.5.3 numa cópia isolada, com dados de treino sintéticos e sem contas reais. Verificaram-se a distribuição, a abertura pelo primeiro bot, as regras no ecrã, o prazo após recarregar, a jogada automática e a abertura imediata pelo vencedor. Respostas simuladas permitiram verificar as quatro cartas durante outra jogada, a décima vaza no resultado e o destino da denúncia. Este ensaio não mede concorrência, segurança do servidor ou qualidade da entropia.

[Telemóvel em retrato](experiencia-jogo/mesa-390.png) · [Telemóvel em paisagem](experiencia-jogo/mesa-667.png) · [Computador](experiencia-jogo/mesa-1366.png)

## Mesa real em homologação local

A segunda execução usou quatro contextos Chromium ligados a Next e Supabase locais. As 40 jogadas pela interface, dez vazas e respectivos vencedores coincidiram nos quatro ecrãs. Houve quatro recibos, 120 pontos e recuperação da mão após uma quebra de ligação. [Ensaio dos quatro contextos](gli/evidencias/navegacao-local.json) · [Duas reconstruções com tempos e créditos](gli/evidencias/partidas-locais.json)

## Prioridades seguintes

1. **Antes de submeter a versão para avaliação**, alargar o arquivo de partidas de teste reproduzíveis com o registo das 40 cartas, tempos, ações automáticas, resultado e movimento dos créditos. Comparar servidor, repetição e regulamento na mesma versão. Incluir empate, reconexão, expiração e recusa de jogada tardia.
2. **Antes de ampliar o acesso**, testar a transição da quarta carta em quatro dispositivos reais. Cruzar as cartas da faixa de resumo com o histórico e o prazo comunicado pelo servidor em redes lentas. Validar também VoiceOver e TalkBack.
