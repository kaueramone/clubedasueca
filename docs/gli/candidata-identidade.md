# Clube da Sueca · Dossiê para pré-avaliação técnica

**Moçambique · demonstração isolada com créditos fictícios · 31 de dezembro de 2026**

Este documento identifica a versão candidata, o que foi exercitado e o que falta confirmar com o operador, a autoridade e a Gaming Laboratories International (GLI). Os resultados são internos. A versão não recebeu certificação e não foi instalada em produção.

## Versão e alcance

- A revisão de aplicação `66ed3b312b80bc943bb46ce9dc08ef8d34496d34` foi reconstruída numa pasta temporária a partir de 337 ficheiros de origem. O ensaio de recuperação instalou as dependências em modo offline e verificou 17 pedidos HTTP. As fontes tipográficas da compilação de teste são locais. As impressões digitais da origem e da compilação constam de [aplicacao.json](evidencias/identidade/aplicacao.json).
- A carga usa os serviços locais Auth, PostgreSQL, PostgREST, Storage e Realtime do Supabase. O cliente de carga envia operações por HTTP e acompanha as notificações por WebSocket. A medição cobre as cinco migrações indicadas em [reconciliacao.json](evidencias/identidade/reconciliacao.json). A segunda hora usou a revisão `d3d6be50cbcacb61d713453d5b8092a4f8a9192f`. A diferença entre as revisões limita-se a quatro ficheiros de teste para a cadência da carga e a origem de rede do navegador. A carga não mediu a renderização de 140 navegadores, a Vercel ou a capacidade do plano alojado.
- Os ensaios usam exclusivamente perfis artificiais e valores de demonstração. Os perfis de carga usam imagens de ensaio e decisões automatizadas de revisores temporários. Não houve consulta a registos civis, pagamentos, prova de vida ou validação de autenticidade por uma entidade emissora.

## Onze pontos de preparação

| Controlo | Implementação e prova | Limite da conclusão |
|---|---|---|
| 1. Documento obrigatório | Perfil com captura ou ficheiro, consentimento e revisão independente. A base exige aprovação, fotografia conferida, maioridade, validade, nome e nascimento para adicionar créditos e ocupar um novo lugar, incluindo o anfitrião. Novo envio anula a aprovação anterior. | A revisão visual depende do revisor. O modo manual é o padrão. A leitura opcional por Gemini fica desativada em ambiente local. |
| 2. Segundo fator | TOTP do Supabase. O documento, as novas participações e a adição de créditos exigem uma sessão com segundo fator confirmado. O registo pode começar sem ele. | Os testes usam segredos efémeros em ambiente local. O operador deve definir como recuperar um fator perdido. |
| 3. Contas repetidas | Apenas uma aprovação por país, tipo e número normalizado. Duas aprovações concorrentes resultaram numa aceitação. O revisor vê um alerta se nome normalizado e nascimento coincidirem com outro documento aprovado. | O alerta pode ser inconclusivo. Um homónimo exige análise humana. Não há deteção universal de documentos distintos de uma mesma pessoa. |
| 4. Limites pessoais | Entradas brutas, perdas e valores em risco, minutos em mesas numa janela móvel de 24 horas. Reduções imediatas. Aumentos exigem MFA e espera de 24 horas. | O tempo inclui espera, soma mesas simultâneas e é verificado a cada entrada. O limite não interrompe uma partida já começada. |
| 5. Conluio | O relatório conta confrontos com pelo menos cinco jogos, séries de cinco aberturas em 60 minutos, vitórias de uma dupla em pelo menos 80% dos jogos e trocas de parceiros no mesmo quarteto. | Os limiares são parâmetros de triagem a validar com o operador. Não constituem prova de conluio ou motivo automático de sanção. |
| 6. Interrupção e anulação | Suspensão mantém o tempo disponível e impede jogadas. A anulação exige proposta e confirmação por outro administrador. O teste verificou quatro devoluções, nenhuma taxa, nenhuma duplicação e avisos para os quatro participantes. | Uma quebra de ligação individual não anula automaticamente a partida. A decisão formal cabe aos revisores autorizados. |
| 7. Auditoria | A correção de expiração por ausência do anfitrião inclui o valor da entrada no evento. A variante histórica foi testada com repetição, reversão e rejeição de definições desconhecidas. | A correção local não reescreve o histórico nem altera a função alojada. |
| 8. Fiscalização | O administrador pode consultar, rever e exportar JSON agregado de 1, 7 ou 30 dias completos de Maputo. Os totais têm de continuar iguais entre as etapas. | É um relatório técnico interno. O formato de entrega e a periodicidade precisam de confirmação. |
| 9. Contas de avaliação | [Guião de quatro jogadores e dois revisores](contas-avaliacao.md). Os dois revisores têm privilégios de administrador temporários num projeto vazio. | A sessão é assistida e local. O acesso externo do laboratório precisa de ambiente e canal acordados. |
| 10. Carga | [Registo da hora](evidencias/identidade/hora.json) e [conferência contabilística](evidencias/identidade/reconciliacao.json). | A rede móvel foi simulada. Não há medição em Android, iPhone ou rede do operador. |
| 11. Dossiê | [Validação de código e testes](evidencias/identidade/validacao.json), [páginas públicas](evidencias/identidade/publico.json), [atualização](evidencias/identidade/atualizacao.json), [recuperação](evidencias/identidade/recuperacao.json) e [avaliação](evidencias/identidade/avaliacao.json). | Material para análise técnica prévia. O laboratório define a edição aplicável, o âmbito e a aceitação. |

## Resultado medido na segunda hora

A carga decorreu entre 02:39:47 e 03:41:21 em Maputo. A janela programada foi de uma hora e a duração medida de atividade foi de 60 minutos e 40 segundos, incluindo o fecho das últimas mesas. Os perfis de rede adicionaram latência simulada de 4G a 112 clientes e de 3G a 28.

| Medição | Resultado observado |
|---|---|
| Participação | 140 contas com TOTP, até 25 mesas em jogo, 20 mesas em espera, 20 clientes à procura e 4529 pesquisas. |
| Partidas | 150 terminadas em seis séries, com 1 500 vazas, 6 000 jogadas e 600 recibos. Houve 3 empates. |
| Entregas de jogadas | 23 850 conferidas. A conta esperada é quatro lugares por jogada menos 150 ausências programadas. Zero faltas, duplicações ou entregas sem correspondência. A notificação adicional foi identificada como abertura, na segunda série, mesa 18, lugar 3, jogada zero. No total, foram 23 851 eventos de jogo. |
| Recuperação de ligação | 150 interrupções programadas. Todas recuperaram a mão e o chat. Nenhuma quebra inesperada. Todas as 140 sessões foram renovadas. |
| Mensagens | 1616 mensagens de mesa, 371 privadas e 159 da comunidade. As entregas corresponderam aos destinatários ligados. O pico combinado medido foi de 66 mensagens por segundo. |
| Percentil 95 | 467 ms para a operação de jogar uma carta, 1,03 s até à atualização dos quatro lugares ligados e 1,89 s para recuperar a vista após reconexão. |
| Créditos fictícios | 14 000 emitidos. As carteiras ficaram com 12 824 e a conta da plataforma com 1176. Diferença zero. As 20 mesas de espera foram canceladas com 200 créditos devolvidos. |
| Admissões | 620 registos conferidos, incluindo as esperas canceladas. Zero divergências de valor em risco. Nenhum administrador ativo na carga. |
| Relógio | 240 de 240 leituras do PostgreSQL sem alarmes. Desvio máximo de 3,5 ms e margem superior de 5 ms. A fonte Hyper‑V registou 248 observações sem incidentes. |

**Por que houve duas execuções.** A [primeira hora](evidencias/identidade/hora-inicial.json) também concluiu 150 partidas com [diferença contabilística zero](evidencias/identidade/reconciliacao-inicial.json). O monitor terminou com código 2 e `SAMPLE_COUNT`. Conservámos as 241 observações válidas. As primeiras 240 cobrem os instantes de 0 a 3 585 segundos. A última ocorreu aos 3 600,01 segundos. O maior desvio no PostgreSQL foi de 5 ms, ou 6 ms com a margem de medição.

A soma repetida dos intervalos a um instante inicial fracionário pode agendar a leitura adicional. O teste `node tests/soak-schedule-tests.cjs` reproduz esse caso e confirma 240 execuções com o cálculo por tempo decorrido. A segunda hora foi executada depois dessa correção, numa nova instância, com as mesmas cinco migrações e sem alterar os limites do monitor.

## Percurso com seis contas no navegador

O Chromium abriu quatro perfis de jogador e dois de revisor em contextos separados. A primeira tentativa parou no envio. O navegador e o servidor foram alinhados em `localhost` para a repetição, mantendo a verificação de origem. A nova instância aceitou o envio de uma imagem de teste. A API recusou a consulta por outro jogador. O crédito foi recusado antes do envio e enquanto o pedido estava pendente. Um revisor aprovou o pedido, e uma operação de 50 créditos elevou o saldo de 100 para 150. A verificação final encontrou seis contas bloqueadas, nenhuma sessão e nenhum administrador ativo. As instâncias descartáveis foram encerradas.

## Atualização e recuperação

Em PostgreSQL descartável, a instalação incremental preservou os dados de 49 tabelas e coincidiu com o catálogo de uma instalação nova. A migração de admissão recusa a ativação quando há mesas abertas. Um anexo histórico permaneceu pendente. A disposição da base de ensaio inclui os três módulos históricos de documentos e a separação de rotinas de 30 de dezembro. Uma instalação sem os pré-requisitos requer preparação própria.

A recuperação física com reprodução do registo de transações até um ponto nomeado recuperou 53 tabelas. A soma de 500 créditos antes da paragem voltou aos 450 do ponto escolhido. Uma nova operação autorizada levou o total a 525, sem diferença nas carteiras. O teste incluiu os metadados de quatro objetos de armazenamento, dois documentos aprovados e os controlos de acesso e limites. Os fatores de autenticação foram simulados nesta prova de PostgreSQL. Os ficheiros binários, o serviço de autenticação e os serviços alojados exigem provas próprias de restauro.

## Antes de uma entrega formal

1. Confirmar com o cliente e a GLI a modalidade de Sueca, o enquadramento em Moçambique, o âmbito da avaliação, a edição aplicável, os requisitos sobre aleatoriedade e o formato de submissão. Usar o [guião de perguntas](perguntas-laboratorio.md).
2. Definir regras operacionais para identidade, localização, retenção e eliminação de documentos, acesso de revisores, contestações, recuperação de MFA e resposta a incidentes. Validar juridicamente os termos e os textos de privacidade antes de recolher dados reais.
3. Revalidar no ambiente autorizado as permissões adicionais de `service_role` identificadas na comparação anterior, o agendador de turnos, o webhook de chat e a rotina de expiração. Evitar copiar permissões por simples equivalência. Confirmar cópia e restauro integral dos ficheiros privados, Auth, configuração, segredos, agendamentos e aplicação alojada.
4. Acordar quem vai fornecer aparelhos e executar os testes físicos. Confirmar relógio com referência externa e persistência da sincronização após reinício. A sincronização Hyper‑V usada na carga é temporária.
5. Se o produto de licenciamento incluir dinheiro real, aprovar uma especificação e uma versão próprias para pagamentos, levantamentos, reconciliação financeira, proteção do jogador e demais controlos do operador. Estes ensaios usam apenas créditos fictícios.

## Reprodução técnica

Os comandos destinam-se a uma máquina de ensaio autorizada. A preparação pressupõe Node.js, dependências do projeto, PostgreSQL local para testes descartáveis, Chromium, Playwright, WSL e Docker. A instalação inicial da CLI e de imagens pode precisar de download. Nunca usar chaves alojadas ou documentos reais.

1. Executar `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db`, `npm run test:candidate`, `npm run test:upgrade`, `npm run test:continuity`, `npm run test:public` e `npm run test:candidate-recovery`. A reconstrução independente usa `node tests/gli-app-restore.cjs 66ed3b312b80bc943bb46ce9dc08ef8d34496d34`.
2. Para a carga, manter a distribuição WSL ativa e executar `npm run local:start-mfa`. Atribuir a `SUECA_LOCAL_DIR` o diretório temporário indicado. Verificar `npm run local:clock`. O monitor da hora requer a origem Hyper‑V da máquina de ensaio.
3. Executar `npm run local:candidate` numa instância vazia. Depois usar `node tests/local-observed-hour.cjs` e, quando a hora terminar, `node tests/gli-candidate-accounting.cjs`. Os relatórios JSON são emitidos na saída padrão. Encerrar apenas a instância descartável com `npm run local:stop`.
4. Usar outra instância vazia para o [ensaio acompanhado](contas-avaliacao.md). O comando `npm run local:evaluation` prepara o esquema e executa o modo automático depois do arranque da nova instância.
5. Na árvore do projeto, `node scripts/check-gli-candidate.cjs` verifica as relações entre resultados e a impressão das cinco migrações. O arquivo de entrega inclui apenas documentação, evidências agregadas e um manifesto de integridade. O código e os segredos não acompanham o pacote.
