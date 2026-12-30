# Registo local de verificação · 30 de dezembro de 2026

Clube da Sueca · Windows x64 · Node 24.22.1 · Next.js 16.5.3 · React 19.3.0

## Revisão de uma hora com WebSockets

O [ensaio local](../websockets.md) da versão com lint limpo confirmou 23 850 entregas, 150 recuperações e 600 recibos durante a hora. Com os dois controlos adicionais foram reconciliados 608 recibos. Usar `node scripts/check-websocket-hour.cjs` e `npm run gli:verify -- docs/gli/evidencias/websockets/amostra`. A versão ensaiada corresponde ao commit `8d2aee0`.

## Revisão candidata 231000

A [revisão das 23h09 UTC](../candidata.md) associa a [amostra](candidata/amostra/manifesto.json) a 461 ficheiros e 17 resultados. A respectiva verificação exige a cópia original de 461 ficheiros. A [actualização](candidata/atualizacao.json) preservou dados e igualou a instalação limpa. A [pausa na espera](candidata/pausa.json) foi testada nos dois sentidos da concorrência. A execução SQL e a compilação pública desta revisão são distintas das anteriores.

## Revisão anterior de continuidade e acesso

A [nova recolha](../continuidade.md) inclui 25 mesas durante sete minutos, 3 975 entregas verificadas, cortes em três fases da interface, agendamento HTTP, TOTP com GoTrue, retirada de privilégios na mesma sessão e [29 partidas conciliadas](continuidade/reconciliacao.json). A [partida de apoio com MFA](continuidade/mfa.json) usou uma instância distinta. As duas instalações chegaram ao mesmo catálogo SQL.

- Passaram `npm run test:continuity`, `npm run test:clock-monitor`, as provas de prazos, restauro, propostas, carga SQL, rede móvel, os 17 programas de `npm test` e as 411 verificações da base, identidade, integridade e convites. A verificação de tipos passou. O lint apresentou 94 avisos e zero erros.
- `npm run gli:continuity` e `npm run gli:deliveries` verificam os resultados guardados. A comparação dos 448 ficheiros e 72 provas do [manifesto anterior](continuidade/amostra/manifesto.json) requer a cópia arquivada dessa revisão.

## Prova anterior de uma hora com a abertura corrigida

A [prova por destinatário](../entregas-realtime.md) confirmou 23 850 avisos de jogada, 150 recuperações e 140 renovações de sessão. O [relatório da hora](entregas/hora.json) inclui 240 observações de PostgreSQL e 248 do PTP do Hyper-V. A [reconciliação](entregas/reconciliacao.json) reconstruiu 162 partidas e conferiu 648 recibos. Passaram os testes de [reinício do Next](entregas/reinicio.json), [quatro navegadores](entregas/navegador.json), [privacidade](entregas/privacidade.json) e [abertura e filtro](entregas/filtro.json).

- Passaram os 17 programas de `npm test`, 411 verificações da base, identidade, integridade e convites, TypeScript, monitorização da hora, rede simulada, propostas, carga SQL e restauro. O lint registou 94 avisos e zero erros.
- `npm run gli:deliveries` verifica as provas dessa fase e 15 controlos negativos. O [manifesto anterior](entregas/amostra/manifesto.json) corresponde aos 424 ficheiros e 49 provas da revisão de então.

## Fase móvel anterior

A [homologação móvel](../homologacao-movel.md) inclui duas execuções de uma hora com 25 mesas, 140 contas sintéticas e redes móveis simuladas. A primeira passou. A segunda completou 150 partidas e [falhou a contagem de notificações](movel-final-falha.json). O diagnóstico por turno foi acrescentado depois da falha. A [reconciliação](movel-reconciliacao.json) e as [provas de privacidade](movel-privacidade.json) têm critérios próprios.

- Passaram os 17 programas de `npm test`, 409 verificações da base, identidade, integridade e convites, `npm run test:mobile` e `npm run test:deadlines`.
- Passaram a verificação de tipos, a [compilação temporária e a prova no navegador](navegacao-movel.json), com 39 páginas geradas, e os ensaios de [motor](movel-motor.json), [propostas](movel-propostas.json) e [restauro](movel-restauro.json). Os três ensaios nativos foram guardados antes da correcção dos bloqueios e voltaram a passar na versão final. O lint registou 94 avisos e zero erros.
- Executar `npm run gli:mobile` para verificar a coerência da recolha e ver o aviso de desvio. O [manifesto anterior](movel/manifesto.json) corresponde aos ficheiros originais daquela fase.

## Primeira fase, preservada como histórico

O [relatório da homologação integrada](../homologacao-local.md) contém as medições com Auth, PostgREST, WebSocket, quatro contextos Chromium e dois ensaios completos de 25 mesas. A [recolha local das 17h33m36s UTC](homologacao/manifesto.json) identifica a base Git e o estado local dos ficheiros inventariados. Inclui alterações ainda fora de um commit. Esta é uma sessão de preparação. Não foi publicada uma versão nem foram entregues ficheiros ao laboratório.

| Verificação | Resultado | Limite da conclusão |
|---|---|---|
| `npm test` | Passaram os 15 programas de teste, incluindo 6 240 comparações, 1 000 partidas simuladas, empate 60–60, 40 faces, relógio, acesso, chat, pausa, oferta aleatória e repetição. | Autenticação, HTTP de fornecedores, eventos e várias interacções usam dados simulados. |
| `npm run test:db` | Passaram 406 verificações, o ensaio da variante de identidade e a triagem administrativa de integridade. A [verificação SQL](../preflight.sql) passou no esquema base local. | PGlite com funções auxiliares locais. A sequência documentada em [database-schema.cjs](../../../tests/database-schema.cjs) selecciona as migrações necessárias. |
| `npm run typecheck` e `npm run build` | Tipos gerados, TypeScript verificado, compilação de produção concluída e 39 de 39 etapas de geração de páginas. | Credenciais fictícias e modo beta. Sem prova de autenticação ou integração com o alojamento. |
| `npm run lint` | Zero erros e 98 avisos. | Rever os avisos antes de fechar a versão candidata. |
| `npm audit --omit=dev` e `npm audit` | Zero vulnerabilidades reportadas em ambas as consultas. Antes das actualizações havia três e doze, respectivamente. | Retrato dos avisos de dependências conhecidas na data do ensaio. |
| `npm run test:capacity` | [25 partidas](free-motor.json), 20 mesas em espera, 20 candidatos e seis sessões SQL. | Apenas PostgreSQL, 140 contas sintéticas. |
| `npm run test:offers` | [336 chamadas e 96 reenvios](free-propostas.json), sem divergências. | 20 anfitriões e 120 candidatos. |
| Histórico `npm run test:capacity -- 300 300 16` | [Primeira medição guardada](capacidade.json), [intermédia](capacidade-final.json) e [última](capacidade-revisao.json) com 300 partidas concluídas cada e zero erros inesperados. | PostgreSQL 17.12 local. 16 sessões, 1 600 contas simuladas. Tempos de fase mista de 70,33 s, 47,69 s e 60,39 s. |
| Histórico `node tests/random-capacity.cjs 100 300 16` | [840 chamadas com 300 pretendentes](propostas.json). 240 confirmações reenviadas com o mesmo identificador, sem débito duplicado. | Ensaio nativo isolado de atribuição de lugares. As propostas não garantem vaga. |
| `npm run local:evidence -- 1000` e `npm run gli:verify -- docs/gli/evidencias/homologacao` | [Amostra de 1 000 baralhos](homologacao/baralhos.jsonl) com 40 cartas distintas por linha. Conferem a amostra, 397 ficheiros e dez provas. | PostgreSQL 17.6 e pgcrypto 1.3. Integridade e estrutura da recolha, sem conclusão estatística ou certificação. |

A [recolha anterior](manifesto.json) e o respectivo [ficheiro de baralhos](baralhos.jsonl) ficam arquivados como histórico de uma versão anterior do código.

## Resultado do catálogo remoto na auditoria anterior

Observação de 29 de dezembro em modo de leitura. Lista reduzida aos campos do [diagnóstico de catálogo](../preflight.sql). Não contém contas, mensagens, cartas, documentos ou segredos.

| Controlo | Resultado observado |
|---|---|
| Baralho, estado individual e jogada | Presentes com permissões básicas verificadas |
| Participação e pausa | Ausentes |
| Lobby paginado e proposta aleatória | Ausentes |
| Actividade, indicadores e processamento em lotes | Ausentes |
| Variante de identidade | Função de elegibilidade documental presente |
| Recibos | Tabela com RLS por confirmar |
| Auditoria de acesso | Gatilho esperado ausente ou inactivo |
| Publicação seleccionada | `game_messages, game_players, games, global_messages, profiles, table_invites` |

A existência de uma assinatura SQL não comprova a definição nem o comportamento de uma função. Repetir esta recolha e comparar definições em homologação após a reconciliação do histórico. [Decisão de publicação e próximos critérios](../README.md)
