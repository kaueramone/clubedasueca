# Prova local de uma hora com 25 mesas por WebSockets

**Resultado aprovado nos critérios internos do ensaio.** Aplicação e migrações do commit `8d2aee0`. A sala esteve sob carga durante 60 minutos e 40 segundos. O arranque e fecho elevaram o tempo total para 61 minutos e 34 segundos. Entre 23h23m30 de 29 de dezembro e 00h25m04 de 30 de dezembro de 2026 UTC, das 01h23 às 02h25 de 30 de dezembro em Maputo.

A [execução integral](evidencias/websockets/hora.json) usou a instância descartável do Supabase em loopback, PostgreSQL 17.6, Auth, PostgREST e Realtime. Os perfis móveis simularam latência, variação de atraso e interrupções. Foram usados créditos fictícios. Este ensaio não mede a capacidade do serviço alojado, das redes de operadoras reais ou de centenas de mesas.

## Qualidade da versão

- O [ESLint](evidencias/websockets/validacao.json) passou de 93 avisos a zero em 168 ficheiros. O comando `npm run lint` passa a falhar com qualquer aviso. Foram revistos tipos de respostas e formulários, importações, imagens e textos alternativos. Passaram a verificação de tipos, os testes funcionais e as 411 verificações da base.
- O perfil fica limitado à conta autenticada. Os convites usam a equipa indicada. O CMS apresenta o conteúdo dos artigos como texto, incluindo eventuais etiquetas HTML. A edição global de SEO está assinalada como indisponível. A demonstração continua sem pagamentos reais.
- Os [453 ficheiros medidos antes da carga](evidencias/websockets/versao.json) conferiram após o fecho. A [amostra de mil baralhos](evidencias/websockets/amostra/manifesto.json) foi recolhida na mesma instância local. O manifesto abrange a aplicação, configurações seleccionadas, migrações, scripts e testes, num total de 462 ficheiros. Inclui os resumos de 11 provas desta revisão e 17 da [anterior](candidata.md). As verificações locais não constituem validação estatística do gerador.

## Participantes e entrega

| Medida | Observação |
|---|---|
| Carga | Seis séries de 25 mesas, 100 jogadores sentados, 20 anfitriões em espera e 20 jogadores em pesquisa. As mesas são abertas e encerradas de forma escalonada. |
| Perfis | 112 sessões com perfil 4G e 28 com perfil 3G. Pico de 140 ligações simultâneas e 140 renovações de sessão. |
| Partidas | 150 partidas, 6 000 jogadas manuais, 150 baralhos completos e 600 recibos. |
| Entregas por turno e destinatário | 23 850 previstas e conferidas. Zero perdidas, duplicadas ou sem correspondência. |
| Chat | 1 616 mensagens de mesa, 371 privadas e 159 comunitárias. O teste repetiu deliberadamente a mesma chave 150 vezes. Cada repetição devolveu o identificador da mensagem original. |
| Recuperações | 150 interrupções programadas. Todas recuperaram a mão e a mensagem em falta. Zero desligamentos inesperados. |
| Lobby | 9 057 consultas da lista e 4 529 pesquisas por nome. |
| Ritmo | Pico de 66 mensagens combinadas e de 19 adesões a canais por segundo, dentro dos limites internos de 100 por segundo. |
| Tempo | 248 leituras da fonte Hyper-V durante a execução, zero incidentes e diferença absoluta máxima de 2 ms entre PostgreSQL e o Windows. A [leitura final](evidencias/websockets/relogio.json) é local. Falta a referência UTC independente. |

O cálculo parte de quatro destinatários para cada uma das 6 000 jogadas. Em 150 jogadas uma pessoa estava desligada de propósito, o que dá 24 000 − 150 = 23 850 entregas em directo. A recuperação da vista é avaliada em separado. O mesmo cálculo deu 6 314 entregas de chat de mesa em directo e 150 recuperações pelo histórico. As 371 mensagens privadas chegaram aos respectivos destinatários e as 159 comunitárias originaram 1 590 entregas nas dez subscrições.

| Tempo em milissegundos | Mediana | Percentil 95 | Máximo |
|---|---:|---:|---:|
| Jogada até à actualização das quatro vistas ligadas | 825 | 1 040 | 1 418 |
| Chat de mesa até aos destinatários ligados | 390 | 578 | 1 010 |
| Reconexão até à recuperação da vista | 998 | 1 898 | 2 106 |
| Recuperação do chat | 185 | 462 | 676 |

## Controlos após a hora

| Prova | Resultado |
|---|---|
| [Privacidade](evidencias/websockets/privacidade.json) | 27 controlos na base. Uma terceira conta não recebeu mensagens privadas ou alterações de saldo alheias. Três operações de servidor recusadas ao jogador. |
| [Expiração](evidencias/websockets/prazo.json) | Após mais de 30 segundos, a jogada tardia foi recusada. Dois trabalhadores produziram uma só jogada automática. |
| [Quatro sessões de Chromium](evidencias/websockets/navegador.json) | Recuperações em 848 ms na distribuição, 381 ms na terceira jogada e 812 ms no resultado. As quatro vistas coincidiram na repetição das dez vazas. O chat recuperou a ordem sem duplicações. |
| [Páginas públicas](evidencias/websockets/publico.json) | Seis páginas em 360 × 800 e 1366 × 768. Doze verificações sem erros de página. Compilação temporária com fontes do sistema e acesso limitado ao computador local. |
| [Histórico](evidencias/websockets/historico.json) e [reconciliação](evidencias/websockets/reconciliacao.json) | As duas partidas adicionais somam-se às 150 da hora, com 152 partidas reconstituídas, 608 recibos, 21 cancelamentos em espera e 21 reembolsos. Zero mesas abertas. Dos 14 000 créditos emitidos, 12 768 ficaram nas carteiras e 1 232 em taxas simuladas. Diferença zero. |

## Conferência offline

Na raiz do projecto, com Node 24 e dependências instaladas, os comandos seguintes conferem os resultados guardados e criam uma pasta de consulta local. O verificador identifica o conjunto original ou o conjunto integral com terminações LF do Git. As provas brutas são preservadas sem conversão.

```powershell
node scripts/check-websocket-hour.cjs
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
npm run gli:kit
```

Para repetir a carga, seguir os [pré-requisitos locais](homologacao-local.md#reprodução-local) e a [sequência anterior](entregas-realtime.md). Nesta revisão a instalação foi feita com `local:start-mfa`, `local:prepare` e `local:catalog`. O ensaio utilizou `local:observed-hour`, seguido de `local:clock`, `local:controls`, `local:deadline`, `local:browser` com `SUECA_BROWSER_MOBILE=1` e `SUECA_BROWSER_PHASES=1`, `local:recall` e `local:reconcile`. O projecto descartável foi encerrado por `local:stop`. Conservar novas execuções em pastas distintas.

A [sessão assistida com administrador](ensaio-assistido.md), as [decisões de âmbito](decisoes.md) e a confirmação formal do laboratório continuam separadas destes resultados. O ensaio não autorizou alterações à base de produção.
