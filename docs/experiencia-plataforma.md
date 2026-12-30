# Experiência da demonstração

## Alterações entregues

| Área | Problema observado | Alteração |
|---|---|---|
| Página inicial | A demonstração sem registo era secundária, e a fotografia mostrava moedas. | A abertura convida a jogar sem conta. A ilustração usa cartas. O registo surge como opção para mesas em dupla. A idade, o território, os créditos fictícios, a licença pendente e os termos estão explícitos. |
| Painel do jogador | A entrada privilegiava a carteira em meticais. Não distinguia uma declaração em falta, uma pausa e uma partida interrompida. | O painel usa a hora do servidor, orienta para a confirmação ou o apoio e oferece o regresso à mesa quando aplicável. A carteira distingue saldo zero de consulta indisponível. O painel deixou de tentar criar perfis e carteiras durante a leitura. |
| Navegação | As versões de computador e telemóvel abriam subscrições repetidas. O atalho de administração dependia de um endereço de email. | O painel partilha os dados de presença e as subscrições de mensagens e saldo. O atalho depende do perfil administrativo. As verificações de acesso continuam no servidor. |
| Chat comunitário | Cada mensagem gerava duas leituras por observador. O envio podia aparecer em duplicado. | O cliente lê o conteúdo do evento e consulta o directório público apenas se o autor for desconhecido. Reutiliza os autores das últimas dez mensagens e reúne as mensagens por identificador. O aviso do chat chama a atenção para o bot e para os dados pessoais. |
| Administração | O total histórico confundia-se com jogos realizados, e erros podiam surgir como zeros. A barra lateral ocupava o ecrã estreito. | A visão geral separa mesas em jogo, mesas em espera, contas activas nos últimos dois minutos e totais. Mostra o momento da consulta em Maputo, permite actualizar os dados e identifica falhas. No telemóvel, o menu abre a pedido. |

## Próximas verificações

1. **Antes de publicar** — em homologação, testar contas de maioridade e declaração válidas, pendentes, pausadas e bloqueadas. Verificar os endereços directos de mesa e de créditos em vários separadores, inclusive depois de uma pausa. As acções devem ser recusadas no servidor mesmo quando um separador mostra informação antiga. Verificar o regresso à mesa após uma quebra de ligação e o acesso ao apoio durante a pausa.
2. **Antes de aumentar o tráfego** — comparar a visão administrativa com os registos de mesas e carteiras, incluindo mais de mil carteiras. Interromper e repor a ligação para verificar como muda a contagem de presenças. Esta contagem inclui pessoas fora das mesas e não demonstra capacidade. Medir a latência do chat comunitário e as leituras por mensagem e por cliente.
3. **Antes de experimentar variantes da página** — observar sessões de teste em telemóveis de gama baixa. Comparar a clareza de “Jogar sem conta” e “Criar conta grátis” e verificar se os participantes distinguem os modos de jogo, reconhecem o carácter fictício dos créditos e conseguem encontrar a pausa.

## Como medir

Para a página inicial, comparar a proporção de visitas elegíveis que chegam à primeira jogada de treino e a proporção de registos iniciados que chegam à confirmação. Para o jogador, medir o tempo até à primeira jogada e a proporção de regressos à mesa que recuperam o estado correcto. Para a administração, acompanhar falhas de consulta e divergências entre contagens e dados de origem. Separar resultados por telemóvel e computador.

Não foram instalados rastreadores nem apurado aumento de conversão. Antes de recolher eventos, definir finalidade, consentimento aplicável, retenção e agregação. Não incluir nomes, mensagens ou dados de pausa em públicos de marketing.

## Validação local

`node tests/platform-ux.cjs` exercita as páginas com dados simulados, incluindo o redireccionamento da autenticação, termos desactualizados, pausas, regresso à mesa e indisponibilidade de métricas. Verifica também a ordem das mensagens e a eliminação de pedidos e mensagens duplicados. A apresentação foi revista no Chrome com HTML local gerado pelo React e Tailwind, nas larguras de 320, 375, 768, 1024, 1280 e 1440 px. Esta revisão não inclui autenticação remota, hidratação da aplicação, entrega de eventos em produção ou certificação independente.
