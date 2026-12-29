# Ensaio assistido de uma partida

Roteiro interno para quatro jogadores e um administrador. Numa sessão, o grupo verifica recusas, uma devolução em espera, uma partida completa, a recuperação do chat e uma denúncia com resposta. Esta folha descreve o que observar. Só preencher os resultados durante a execução. O laboratório ainda terá de confirmar o âmbito e a forma de apresentação.

## Preparar a sala

- Usar uma instância local de demonstração em modo `beta`, sem tráfego de terceiros, mesas abertas ou propostas pendentes. Bloquear destinos externos. Usar apenas os canais locais da mesa e do apoio. Não usar os botões de partilha.
- Reservar cinco perfis de navegador isolados e já autenticados com contas fictícias. **J1** abre as mesas, **J2** testa a proposta, **J3** apresenta a denúncia, **J4** verifica a privacidade e **ADM** conduz a sessão e anota resultados. Preparar um modo de cortar apenas a ligação de um dos jogadores no navegador. Não interromper o servidor.
- Usar quatro contas adultas de teste com elegibilidade confirmada, sem pausa e com 100,00 créditos cada. Confirmar em **Carteira** e **Confirmar elegibilidade ou activar uma pausa**. Se a pergunta de idade surgir, a resposta de adulto cabe aos participantes adultos. A declaração territorial não verifica a localização.
- Preparar ADM com autenticador local já associado e sessão ainda sem segundo factor. O acesso pelo formulário de início de sessão depende do Turnstile externo. Se faltarem sessões locais autorizadas, registar o bloqueio e parar. Não desactivar a verificação. A [prova de navegador](../../tests/local-browser.cjs) parte de sessões de jogadores preparadas e não abre uma sala assistida com administrador.
- Escolher um código curto para a sessão, por exemplo `E07`. Manter as mãos privadas durante o jogo. ADM anota contagens e confirmações verbais sobre o que cada pessoa vê. Nunca pedir a alguém para mostrar cartas ainda por jogar.

## 1. Verificar os acessos e o saldo

| Quem | Acção | O que confirmar |
|---|---|---|
| J4 | Abrir `/admin/chat` no próprio perfil. | Volta a `/dashboard` sem ver a fila. Se vir pedidos alheios, interromper a sessão. |
| ADM | Abrir `/admin`. Em **Segurança administrativa**, usar em privado **Código do autenticador** e **Confirmar e entrar**. | Antes do código, encaminhamento para `/dashboard/security`. Depois, **Visão geral**. Se a sessão já tinha segundo factor, marcar a recusa como não ensaiada. |
| ADM | Premir **Actualizar dados**. Anotar hora, **Créditos nas carteiras** e **Taxas simuladas acumuladas**. | **Em espera** e **Em jogo** a zero. Os totais incluem outras contas. Usar diferenças entre consultas. **Indisponível** não vale zero. |
| J1 | Em **Jogar → Criar uma mesa**, seleccionar **250 créditos** e premir **Criar Mesa** uma vez. | Com 100,00, surge «Saldo insuficiente». Confirmar em **Carteira → Ver movimentos** que não houve débito e com ADM que não surgiu mesa. Silêncio ou erro de rede não comprova recusa. |
| J2 | Em **Carteira → Sobre levantamentos**, verificar a indisponibilidade. Voltar e escolher **Adicionar créditos**, substituir a quantidade por **50** e premir **Adicionar gratuitamente** uma vez. | Saldo 150,00 e um único movimento de +50,00. Se a variante documental impedir o acréscimo, anotar o aviso e conferir que ficou em 100,00. Não enviar documentos. Com saldo suficiente, continuar e usar o valor observado nos cálculos. |

Se uma operação ficar por confirmar, consultar o histórico e actualizar a carteira antes de qualquer repetição. Se houver débito inesperado, suspender novas entradas e preservar a diferença.

## 2. Recusar, cancelar e entrar

1. J1 escolhe **50 créditos** e **Criar Mesa**. Chamar a esta mesa **M0**. Confirmar «1/4 na mesa» e saldo 50,00. J2 abre **Jogar → Mesa aleatória → Pedir proposta**. Verificar anfitrião, ocupação, entrada e prazo de 60 segundos do servidor. Não há reserva. J2 escolhe **Recusar**. Confirmar a mensagem de recusa, saldo inalterado de J2 e apenas um ocupante.
2. J1 usa **Cancelar Mesa** dentro da mesa ainda em espera e confirma. Conferir os movimentos de −50,00 e +50,00, o saldo reposto em 100,00 e zero mesas em espera. Se a devolução não for confirmada, parar aqui.
3. Anotar o saldo de cada jogador antes da próxima entrada. J1 cria **M1** por 50. J2 pede nova proposta e, se corresponder a M1, usa **Confirmar entrada · 50 créditos**. J1 confirma 2/4. J3 procura o anfitrião em **Mesas Disponíveis**, escolhe **Equipa A** e usa **Sentar na Mesa**. Com a ordem indicada, J1 e J3 ocupam a dupla A. Conferir 3/4.
4. J4 tenta **Equipa A → Sentar na Mesa**. Confirmar o aviso de equipa completa, 3/4 na vista de J1 e saldo inalterado de J4 no histórico. J4 volta ao lobby, escolhe **Equipa B** e entra. O quarto lugar inicia o jogo. ADM actualiza a visão geral e verifica uma mesa em jogo.

## 3. Jogar e demonstrar a entrega

Cada jogador confirma dez cartas próprias, o mesmo trunfo e a equipa. Apenas quem vê **A tua vez** deve conseguir seleccionar uma carta legal. O primeiro toque selecciona, o segundo na mesma carta confirma. Verificar que uma carta de outro naipe fica desactivada quando é possível seguir o naipe de saída. O relógio de 30 segundos continua com **Regras** ou o chat abertos.

Distribuir estes passos por turnos consecutivos, sem combinar jogadas. Usar **Abrir chat**, **Mensagem de chat**, **Enviar mensagem** e **Fechar chat**. Os marcadores são fictícios e exclusivos da mesa.

| Momento | Procedimento | Confirmações esperadas |
|---|---|---|
| Antes do corte | Um jogador envia `E07-1`. Escolher como destinatário do corte quem acabou de jogar. | Quatro vistas mostram o primeiro marcador uma vez. |
| Durante o corte | Desligar apenas esse navegador. Outro jogador envia `E07-2` e quem tem a vez joga. | Três vistas recebem o marcador e a carta. A vista isolada mantém o estado anterior e apresenta aviso de ligação ou sincronização. |
| Regresso | Retomar a ligação antes da próxima vez da pessoa isolada. Antes de ela escrever, conferir a mão, a carta em falta ou a última vaza e o chat. | A mão mantém-se se não houve jogada dessa pessoa. As quatro vistas mostram `1, 2` em ordem. Anotar tempo até à recuperação e qualquer recarregamento manual necessário. |
| Resposta | A pessoa que regressou envia `E07-3`. | Cada vista mostra `1, 2, 3` uma única vez por marcador. A confirmação do remetente sozinha é insuficiente. |

Continuar até às dez vazas. Conferir as quatro cartas e o vencedor da primeira vaza nas quatro vistas, incluindo a quarta carta. Se um turno expirar, anotar a vaza e conferir depois **Automática por tempo esgotado**. Em **Resultado do jogo**, comparar os pontos pelas letras A e B, pois «Nós» varia. A soma deve ser 120. Usar **Sair**.

## 4. Conferir a partida e os créditos

Cada jogador abre **Histórico → Partidas terminadas → Rever as 10 vazas e o recibo**. Confirmar a mesma referência M1, dez vazas com quatro cartas cada, trunfo, resultado e saldo histórico. Comparar a primeira e a última vaza nas quatro vistas. Conferir também **Movimentos de créditos** e a carteira actual. Se surgir **Recibo indisponível**, assinalar a falta.

| Desfecho observado | Recebimento individual | Variação desde a entrada em M1 | Comissão total |
|---|---|---|---|
| Vitória de A ou B | 80,00 para cada vencedor e zero para cada vencido | +30,00 ou −50,00 | 40,00 |
| Empate 60–60 | Devolução de 50,00 a cada jogador | Zero | Zero |

Contar a comissão **uma vez por mesa**. ADM volta a **Actualizar dados**. Sem outras operações, a variação das carteiras mais a variação das taxas deve igualar o acréscimo confirmado de J2. Com +50,00 e vitória, os quatro saldos somam 410,00 e a taxa é 40,00. Em empate somam 450,00. Marcar o outro desfecho como não ensaiado.

## 5. Apresentar uma denúncia e verificar a resposta

1. Na repetição de M1, J3 abre **Comunicar uma suspeita ou contestar o resultado**. Confere **Mesa a confirmar**, inicia o assunto com `E07` e descreve uma dúvida simulada sobre uma vaza e um lugar observados. Usar **Abrir pedido** uma vez. Em **Os meus pedidos**, verificar **Participação confirmada**, M1 e **Em espera**. Designar o pedido **P1**. J4 abre **Início → Pedir apoio → Atualizar lista** e confirma que P1 não aparece.
2. ADM abre **Chat de apoio** em `/admin/chat`, mantém **Todas as conversas** e cola a referência completa visível em P1 no campo **Referência completa do pedido ou da mesa**. Usar **Procurar** e comparar os números do pedido nos dois ecrãs. Repetir a pesquisa com a referência completa de M1. Abrir P1 e confirmar J3, o código `E07` e a referência estruturada da mesa. O assunto isolado não comprova participação. No selector **Estado do chamado**, escolher **Em resolução** e depois tentar **Resolvido** sem responder. Esperar «Responda à última mensagem do jogador antes de encerrar a denúncia.» Confirmar que o estado se manteve em ambas as vistas.
3. ADM consulta **Integridade das mesas**. O limiar é de cinco mesas terminadas com lugares válidos, abertas nos últimos sete dias. Uma única partida nova pode não produzir sinais. Rever com J3 a vaza pública na repetição terminada. O painel de integridade não abre o recibo de J3. Registar o que foi possível observar, sem inferir conluio ou aplicar sanções.
4. ADM volta a P1 e usa **Resposta ao utilizador → Enviar** para explicar o que verificou e o limite da conclusão. J3 confirma a resposta no próprio pedido. ADM selecciona **Resolvido**. J3 usa **Nova mensagem → Enviar à equipa** para pedir esclarecimento. Confirmar **Em espera** no mesmo P1. ADM responde novamente e encerra. J3 reabre a página e selecciona P1 para confirmar ambas as respostas e o estado final. Os saldos e o resultado devem manter-se.

A conversa aberta e a fila podem demorar a actualizar. Há consultas periódicas de dez segundos. Distinguir entrega espontânea, recuperação após actualização e ausência de entrega. O prazo observado nesta sessão não estabelece um compromisso de atendimento. Com mais de 25 pedidos, usar **Seguinte**. Com mais de 50 mensagens, usar **Mensagens anteriores** e **Voltar às últimas mensagens para responder**. A [regressão local](../../tests/support-pages.cjs) simula estas quantidades e o transporte. Usar a marcação «não ensaiado» para páginas que esta sessão não produziu.

## 6. Pausar enquanto se espera

Fazer este passo no fim, apenas com contas de ensaio descartáveis. Uma pausa confirmada mantém-se mesmo se o jogador aceitar as condições outra vez.

1. Com a partida anterior fechada, J1, J2 e J3 registam os respectivos saldos. J1 cria uma nova mesa de 50 créditos. J2 e J3 entram. J4 fica de fora. Confirmar três lugares ocupados e um débito por jogador.
2. J2 abre **Participação responsável**, escolhe um dia e usa **Activar pausa**. Confirmar a data final, dois lugares ocupados e a devolução de 50 a J2. A entrada de J1 e a de J3 continuam na mesa. Confirmar que J2 pode consultar o apoio e já não consegue voltar à mesa.
3. J1 activa a pausa com dois lugares ocupados. A mesa deve sair do lobby. J1 e J3 devem recuperar 50 cada, J2 não recebe uma segunda devolução. Conferir os três saldos iniciais, três movimentos de devolução no total e taxa zero. ADM confirma o estado do lobby. Não alterar o relógio para recuperar as contas.

## Fechar e entregar o registo interno

| Caso | Início e fim UTC | Perfis e referência curta | Esperado e observado | Resultado | Desvio, responsável e repetição |
|---|---|---|---|---|---|
| Uma linha por verificação | … | … | … | Passou / Falhou / Bloqueado / Não ensaiado | … |

Anotar a versão ensaiada, ambiente, navegador, tipo de corte e fuso dos ecrãs. Distinguir as horas de Maputo das horas locais do navegador. Guardar os quatro cálculos de saldo, contagens de entregas e número de actualizações manuais. Conservar qualquer correspondência entre M0, M1, P1 e referências completas apenas em registo restrito. O resumo interno exclui endereços, nomes, mensagens privadas, mãos, credenciais, códigos, QR e cookies. Não sobrescrever provas anteriores.

ADM confirma zero mesas abertas e regista os casos pendentes. Em **Voltar ao jogo**, regressa ao painel. Todos usam **Terminar sessão**. Identificar responsável pela revisão do registo e data. Nenhum envio externo faz parte deste ensaio.

Uma sessão não prova capacidade, aleatoriedade, segurança de acesso directo aos dados ou revisão independente por outro administrador. Consultar separadamente [acesso](acesso.md), [lugares](lugares.md), [apoio](apoio.md), [entregas](entregas-realtime.md) e [conciliação por período](periodo.md).
