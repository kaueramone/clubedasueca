# Ensaio em Android e iPhone em Moçambique

**Por executar em dispositivos físicos.** [Abrir a ficha offline](index.html) num computador de apoio. É um ficheiro autónomo. Pode copiá-lo para uma pasta local e abri-lo no navegador sem instalar aplicações. A ficha funciona sem rede. A partida precisa de acesso à sala de homologação.

O objectivo é observar o jogo em duas sessões físicas, uma no Chrome em Android e outra no Safari em iPhone, com a mesma versão da aplicação. O [ensaio local por WebSockets](../websockets.md) serve de referência para os casos. Os tempos medidos na simulação não são limites de aprovação em redes reais. A [matriz GLI](../matriz.md) mantém em aberto a validação em equipamento físico.

## Verificar o que é possível ensaiar

Abra [Antes de começar](index.html#planning) na ficha. Confirme as cinco condições comuns. Para cada aparelho, seleccione apenas o acesso já autorizado e confirmado à mesma sala privada. A ficha calcula quantas das 16 observações podem ser planeadas. A contagem inicial é zero. As escolhas ficam apenas na página, fora do JSON, e podem ser apagadas em **Limpar preparação**. O planeador não detecta equipamentos, não consulta serviços nem inicia partidas.

| Situação por aparelho | Etapas previstas | Como proceder |
|---|---:|---|
| Aparelho em falta, condições por confirmar, acesso apenas no computador ou sala pública | 0 de 8 | Manter a ficha em branco. Confirmar primeiro o equipamento e a sala privada. |
| Wi-Fi privado confirmado, mas sem garantia de acesso privado ou de custo zero pela rede móvel | 7 de 8 | Manter os dados desligados. Na prova física, seleccionar **Só Wi-Fi** e assinalar a etapa 03 como **Impedido** com o motivo correspondente. |
| Wi-Fi e rede móvel privados confirmados, com dados incluídos sem custo adicional | 8 de 8 | Planear a troca de rede apenas neste aparelho. A segunda plataforma pode ter condições diferentes. |

O [servidor de teste](../../../tests/local-browser.cjs) e a [instalação local do Supabase](../../../tests/local-stack.sh) restringem as ligações ao próprio computador. No telemóvel, `127.0.0.1` aponta para o telemóvel. Estar na mesma rede Wi-Fi não dá acesso a esta instalação. O ensaio físico exige uma sala autorizada já acessível ao aparelho, incluindo a aplicação, as chamadas à API e os eventos em tempo real. Não mudar os limites de ligação dos testes para contornar esta restrição.

Se a equipa tiver apenas um aparelho disponível, é possível ensaiá-lo primeiro e guardar a respectiva ficha. Para concluir o par, é preciso posteriormente observar a outra plataforma na mesma revisão. Não copiar as medições de uma sessão para a outra.

Para observar a página inicial sem usar dados móveis, consultar a [preparação opcional por USB em Android](usb.md). A simulação não conta como observação de campo.

## Preparação sem custos adicionais

1. Reservar dois telemóveis de teste e uma estação de observação. Fazer uma partida de cada vez, sem testes de volume. Usar material existente, uma rede privada de ensaio e uma instância isolada já autorizada, sem ligação a produção. Não abrir portas públicas, expor a base, desactivar controlos ou instalar aplicações pagas. Se houver apenas uma instância acessível por `127.0.0.1` no computador, o telefone não consegue alcançá-la nesse endereço. Registar o impedimento até existir acesso privado ao ambiente de teste.
2. Confirmar que os dados móveis estão incluídos sem custo adicional, sem roaming nem compra automática de pacotes, e que o destino de homologação é acessível pelas duas redes. Em caso de dúvida, deixar os dados desligados, seleccionar **Só Wi-Fi** e assinalar **Impedido** na mudança de rede. Também se pode testar o corte e a retoma pela mesma rede Wi-Fi. A ficha ficará parcial.
3. Preparar cinco contas adultas de teste já autorizadas no ambiente isolado. J1 usa o telemóvel em prova. J2 a J4 completam a mesa em sessões separadas. J5 acompanha de fora. J1 a J4 precisam de pelo menos 50 créditos fictícios cada e de elegibilidade confirmada. Usar o [roteiro assistido](../ensaio-assistido.md) para os acessos. Se faltarem sessões, equipamento, rede ou autorizações, assinalar o impedimento. Não carregar documentos nem fazer pagamentos.
4. Anotar o identificador Git completo da versão efectivamente instalada, as versões principais do sistema e do navegador, a geração de rede visível e os horários locais de Maputo (UTC+2). O comando `git rev-parse HEAD` só identifica a versão correcta quando se usa a mesma revisão na sala. Não guardar modelos únicos, números de série, contactos, nomes, localizações precisas, endereços de rede, tokens, identificadores das contas ou da mesa, capturas de ecrã, cartas e mensagens. O formulário só admite dados estruturados.
5. Manter a hora automática nos aparelhos. Anotar diferenças apenas entre contadores do mesmo turno. O [prazo do servidor](../relogio-cliente.md) continua a valer durante uma falha de ligação. A prova de [sincronização UTC](../monitorizacao-hora.md) exige uma referência independente.

## No terreno

A pessoa que observa usa um cronómetro local e preenche a ficha noutro ecrã. Marcar o início da medição no gesto que repõe a rede ou muda de ligação e o fim quando o estado indicado já está visível e utilizável. Arredondar por excesso para o segundo inteiro. Nunca introduzir zero em substituição de um valor desconhecido.

| Etapa | Acção e observação |
|---|---|
| 01 · Mesa | J1 cria uma mesa de 50 créditos. Cortar a ligação de J1 durante cinco segundos antes da entrada de J4. Ao voltar, verificar dez cartas iniciais por pessoa, um débito por jogador, trunfo, botões e leitura nas duas orientações. Cada pessoa confirma a sua contagem sem mostrar a mão. |
| 02 · Prazo | Ao mesmo sinal, J1 e J2 dizem o tempo que falta no mesmo turno. Repetir perto do fim e registar a maior diferença absoluta. A selecção de uma carta sem confirmação não a deve jogar. Se o prazo reiniciar, assinalar desvio. |
| 03 · Mudança de rede | Logo após jogar, J1 muda de Wi-Fi para dados móveis. O jogador seguinte faz uma jogada. J1 regressa ao Wi-Fi depois de a ver. Medir ambas as retomas e verificar que há apenas uma jogada, sem nova entrada ou débito. |
| 04 · Suspensão | No início do turno de J1, seleccionar uma carta sem confirmar. Desligar o Wi-Fi e os dados, bloquear o ecrã durante pelo menos 35 segundos e voltar à mesa. J2 confirma uma só jogada automática nesse turno. Verificar que a selecção caducada desapareceu e não passou para outro turno. |
| 05 · Chat | J2 envia apenas M1, M2 e M3 na mesa. J1 desliga-se durante cinco segundos após M1, perde M2 em directo e regressa antes de M3. Verificar ordem e contagem após reabrir a conversa. |
| 06 · Privacidade | J1 envia P1 em privado a J2. J3 e J5 não devem ver o conteúdo. J5 não recebe mãos, movimentos ou recibos de terceiros. Não procurar dados reais. |
| 07 · Resultado | J1 corta a rede antes da última carta. Se ainda não jogou, aguardar a jogada automática. J1 regressa após a liquidação. Conferir as quatro vistas, dez vazas, quarenta jogadas e 120 pontos entre as equipas. |
| 08 · Saldo | J1 a J4 conferem os próprios movimentos e recibos após recarregar. Somar os saldos finais dos quatro e a taxa da mesa. Subtrair os quatro saldos iniciais. Registar o valor absoluto da diferença em centésimos de crédito. Esperam-se zero, quatro recibos e nenhuma mesa em aberto. |

**Android e Chrome.** Desactivar temporariamente a mudança automática para dados quando for preciso um corte total. Usar os controlos de Wi-Fi e dados móveis e confirmar que nenhuma ligação ficou activa. Observar o regresso pelo selector de aplicações, a rotação e o efeito do teclado no chat.

**iPhone e Safari.** Para um corte total, verificar em Definições se o Wi-Fi e os dados móveis ficaram desligados. Confirmar a rede visível antes de medir o regresso. Verificar a barra inferior do Safari, as margens do ecrã, o teclado e o regresso após desbloquear. Repor as definições iniciais dos aparelhos no fim.

Parar imediatamente se surgirem dados alheios, movimentos inesperados ou conteúdo de produção. Assinalar **Desvio**, escolher o motivo e guardar a ficha parcial. Não insistir na operação nem incluir o conteúdo exposto. Se a observação não chegou a ser possível, usar **Impedido** com o motivo. Deixar por ensaiar o que ainda não foi feito.

## Guardar, retomar e conferir

- **Guardar JSON** exporta o estado actual, incluindo rascunhos. Confirmar a existência do ficheiro numa pasta local privada, sem sincronização externa. Não existe gravação automática. **Importar JSON** retoma uma ficha. Uma nova alteração retira a marca de revisão. Preservar cada original antes de repetir um ensaio.
- No fim da sessão, completar a hora final. Uma segunda pessoa confere as observações antes de assinalar a revisão. Uma ficha completa exige o dispositivo físico declarado, os oito resultados conformes, medições coerentes e revisão. Um desvio deve permanecer registado mesmo quando o caso for repetido com êxito. Os intervalos do formulário são verificações internas de preenchimento, sem pretensão de definir os critérios do laboratório.
- **Comparar duas fichas JSON** verifica simultaneamente Android e iOS na mesma versão Git, sem substituir a ficha em curso. O verificador não autentica declarações humanas, localização, relógios ou autoria. A revisão independente deve conservar os comprovativos autorizados fora da ficha de circulação.

### Verificação opcional com Node

Os comandos seguintes funcionam na raiz do projecto, sem iniciar a aplicação. O primeiro testa as regras com dados sintéticos em memória. Os outros lêem uma ou duas fichas locais. Substituir os caminhos pelos dos ficheiros guardados.

```powershell
node tests/gli-devices.cjs
node tests/gli-devices.cjs --verificar "android.json"
node tests/gli-devices.cjs --verificar "android.json" "ios.json"
```

O verificador devolve código `0` para preenchimento completo no âmbito indicado, `1` para formato recusado ou erro de leitura e `2` para evidência incompleta, incoerente ou com desvio. Se houver apenas uma ficha, o resultado só se aplica à plataforma observada.

O primeiro comando também verifica 3 200 combinações de condições, acesso e custos sem detectar equipamentos. Com Playwright e Chromium já instalados, pode executar `node tests/gli-devices-browser.cjs`. O teste aceita os caminhos locais em `SUECA_PLAYWRIGHT` e `SUECA_CHROMIUM`. Valida a ficha em 320, 390, 844 e 1366 píxeis, sem comunicações externas. Confirma que as selecções da preparação não criam resultados nem alteram o JSON. Nenhuma observação de um telemóvel físico é gerada.
