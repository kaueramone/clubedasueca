# Homologação isolada do Clube da Sueca

**29 de dezembro de 2026 · Créditos fictícios · Primeira fase concluída**

> Registo histórico da versão das 17h33. A [fase móvel](homologacao-movel.md) documenta a correcção do relógio e os primeiros ensaios prolongados. Ver também a [nova investigação e a recolha actual](entregas-realtime.md). Os desvios e os valores abaixo referem-se à primeira fase.

O cenário de 140 sessões concluiu duas séries de 25 mesas por HTTP e WebSocket, com 20 anfitriões à espera e 20 pessoas a procurar mesa. A interface Next.js também concluiu uma partida completa em quatro contextos Chromium independentes. A capacidade do serviço alojado e a aprovação do laboratório continuam por demonstrar.

## Orçamento do plano gratuito

O perfil usa os limites públicos como referência de engenharia. O Supabase local não aplica a facturação, o processamento partilhado, o tráfego de rede móvel ou todas as restrições de um projecto alojado. [Limites oficiais do Realtime](https://supabase.com/docs/guides/realtime/limits)

| Medida na última série | Observado | Referência Free | Margem aritmética |
|---|---:|---:|---:|
| Ligações WebSocket simultâneas | 140 | 200 | 60 |
| Entradas em canais por segundo | 24 | 100 | 76 |
| Mensagens por segundo, envio e recepção, incluindo controlo | 80 | 100 | 20 |

A medição usa janelas deslizantes de um segundo no cliente. O pico de 48 entregas de alterações da base já está incluído na contagem de mensagens. O pico de 80 é uma aproximação conservadora para o conjunto observado. O contador do fornecedor pode classificar eventos de forma diferente.

Foram criadas 140 contas sintéticas no Auth local. A atribuição inicial de sessões, por palavra-passe e sem envio de email, demorou 292,13 s. Após os primeiros 20 logins o gerador aguardou pelo menos 2,1 s antes dos seguintes. O percurso de palavra-passe partilha o limite de emissão de tokens, com 150 pedidos por cinco minutos e uma rajada de 30 por IP por defeito. [Limites do Auth](https://supabase.com/docs/guides/auth/rate-limits)

**Limite de interpretação.** O tráfego foi espaçado pelo gerador. A aplicação não adquiriu um limite global de 140 pessoas. Uma mensagem do chat comunitário enviada a 140 subscritores já poderia exceder 100 entregas num segundo. As quotas mensais de mensagens e transferência dependem do tempo de utilização e de outros serviços. Não extrapolar estes ensaios breves para o mês inteiro.

## Resultados integrados

| Indicador | [Primeira série completa](evidencias/free-completo.json) | [Repetição com medição nos dois sentidos](evidencias/free-total.json) |
|---|---:|---:|
| Tempo medido, incluindo entrada nos canais | 183,28 s | 173,44 s |
| Mesas concluídas com os clientes ligados | 25 | 25 |
| Cartas jogadas por pedidos HTTP | 1 000 | 1 000 |
| Entregas de actualizações das mesas | 4 000 | 4 000 |
| Vistas individuais verificadas | 4 104 | 4 104 |
| Consultas de listagem e pesquisa | 820 | 820 |
| Entrada em canais, incluindo reconexão | 665 | 665 |
| Recibos de liquidação | 100 | 100 |
| Tempo de recuperação de um WebSocket | 556 ms | 531 ms |
| Envio da carta até às quatro vistas, p95 | 365 ms | 205 ms |
| Confirmação HTTP até às quatro vistas, p95 | 326 ms | 190 ms |
| Envio até às quatro vistas, máximo | 3 578 ms | 741 ms |

O gerador [free-realtime.cjs](../../tests/free-realtime.cjs) utiliza o cliente Supabase para Node. Abre canais para perfil, carteira, mensagens privadas e convites e, nas mesas activas, para a actualização da partida. Reabre uma ligação a meio do ensaio. Compara o estado público nas quatro respostas e verifica que as mãos dos adversários permanecem ocultas. Os tempos incluem a leitura das quatro vistas, sem renderização do navegador. Participaram 100 jogadores, 20 anfitriões e 20 candidatos. O cancelamento das 20 mesas em espera devolveu os respectivos créditos. A segunda série começou e acabou com **14 000 créditos** entre carteiras e taxas simuladas.

A [execução curta](evidencias/free-realtime.json) mediu apenas 136 cartas online. Uma mesa terminou online e as outras 24 foram concluídas pelo processamento de prazos acelerados após desligar os clientes. As duas séries completas posteriores terminaram sem acelerar os relógios nem jogar automaticamente. Os [testes do motor](evidencias/free-motor.json) e de [concorrência por vagas](evidencias/free-propostas.json) são ensaios SQL separados com seis sessões de base de dados cada.

## Controlos exercitados

| Domínio | Prova e conclusão |
|---|---|
| Interface | [Quatro contextos Chromium](evidencias/navegacao-local.json) em quatro dimensões de ecrã jogaram 40 cartas pela interface. As dez vazas, o vencedor de cada uma e o histórico coincidiram. Foram verificadas 201 leituras de estado. Uma interrupção após a primeira carta recuperou em 121 ms com a mão intacta. A cópia temporária do Next usou fontes de sistema e sessões sintéticas por cookies. |
| Privacidade | [Três contas com os mesmos filtros](evidencias/free-privacidade.json) receberam apenas os eventos autorizados. O remetente e o destinatário receberam uma mensagem cada. Só o titular recebeu os dois movimentos de saldo. A terceira conta não recebeu nenhum desses eventos nem leu os dados por HTTP. O destinatário pôde confirmar leitura e não pôde alterar o texto. |
| Identidade e acessos | A sequência inclui as tabelas documentais, a revisão de segurança, MFA, pausa, lobby e controlos posteriores. O crédito adicional sem verificação documental foi recusado. Três funções de servidor recusaram acesso de jogador. Não houve recolha de BI, comunicação com prestadores nem aprovação de um processo KYC. |
| Prazo | Na [prova de interrupção](evidencias/free-prazo.json) o cliente aguardou mais de 30 segundos reais. A jogada tardia foi recusada. Dois pedidos concorrentes do serviço produziram uma só jogada automática, 817 ms após o prazo. As 39 seguintes foram manuais. O teste invocou o processamento directamente. Falta comprovar o agendador real. |
| Consulta e reconciliação | [Duas reconstruções](evidencias/partidas-locais.json) conservam cartas, lugar, tempos, origem das jogadas, contagem, vencedor, taxa e saldos. Uma tem expiração e a outra foi jogada no navegador. Ambas foram validadas pelo mesmo código de consulta do produto. |
| Integridade | [Triagem de padrões](integridade.md) em área administrativa, com limiar experimental de cinco mesas em sete dias e revisão humana. As permissões, mudanças de equipa e excepções foram testadas com dados sintéticos. |
| Continuidade | [Restauro lógico](evidencias/restauro-local.json) após seis cartas. Treze tabelas foram transferidas por COPY em memória para outro PostgreSQL 17.12. A recuperação verificada demorou 15,10 s a partir do fim da exportação. Coincidiram turno, prazo, mãos e carteiras. As restantes 34 cartas terminaram com uma liquidação e 400 créditos conservados. A prova excluiu objectos, serviços Auth reais, arquivo durável e recuperação para um instante específico. |
| Gerador | [1 000 permutações](evidencias/homologacao/baralhos.jsonl) da função instalada no Supabase local 17.6 com pgcrypto 1.3. O [manifesto](evidencias/homologacao/manifesto.json) identifica a definição, 397 ficheiros e dez provas. A função teve o mesmo SHA-256 na execução com PostgreSQL 17.12. A avaliação estatística independente está pendente. |

No conjunto da instância Supabase, a consulta de fecho registou 77 partidas terminadas, 3 080 jogadas, 308 recibos, zero mesas abertas e 14 000 créditos reconciliados. Este total acumula as três cargas e os dois casos individuais. O ensaio de restauro ocorreu à parte.

## Desvios e condições de saída

1. **Relógios.** O PostgreSQL em WSL esteve aproximadamente 109 s adiantado face ao Windows em 41 leituras. O cronómetro da mesa usa o prazo relativo do servidor e divergiu no máximo um segundo nas 40 amostras da interface. A linha temporal multi-serviço continua afectada. Sincronizar os sistemas e repetir a recolha antes de aceitar os carimbos temporais como prova. Nenhum relógio do computador foi alterado.
2. **Arranque do Realtime.** Na primeira ligação, um teste não recebeu todos os avisos privados a tempo. Os registos mostraram inicialização da publicação interna. A repetição com o serviço preparado e espera de 900 ms passou. Isto não garante entrega de cada evento no arranque a frio. Manter a recuperação por leitura, validar a disponibilidade na abertura e repetir com perda de rede.
3. **Carga.** As séries completas duraram cerca de três minutos. Faltam um ensaio prolongado, entrada simultânea em massa, conversas activas, actualização de credenciais, falha do agendador e redes móveis reais. A medição local não permite prometer capacidade na Internet. Para um piloto, conservar a margem e começar com menos sessões.
4. **Norma.** Aguardar decisões sobre ausência formal, suspensão, anulação e compensação, critérios de conluio e aprovação da modalidade. Faltam comprovação de identidade e território, segurança independente, continuidade integral, versão fechada e definição do âmbito pelo laboratório e pela IGJ. [Matriz de requisitos](matriz.md)

## Reprodução local

Os comandos pressupõem Node 24, npm, WSL Ubuntu 24.04 x64 e Docker em Linux. A execução usou Supabase CLI 2.81.3, PostgreSQL 17.6, GoTrue 2.187.0, PostgREST 14.5, Realtime 2.78.10, Kong 2.8.1 e Storage 1.41.8. O arranque pode descarregar ferramentas públicas e imagens em falta. Não é necessário iniciar sessão numa conta Supabase. O projecto Docker dedicado expõe a API e a base apenas em `127.0.0.1`, portas 56741 e 56742. O [instalador](../../tests/database-schema.cjs) selecciona as migrações e substitui dependências do agendador, sem webhooks externos.

```powershell
npm ci
npm run local:start
```

Definir `$env:SUECA_LOCAL_DIR` com o directório exacto que o arranque imprimiu, do formato `/tmp/sueca-gli.XXXXXXXX`. A inicialização da base exige uma instância vazia. As credenciais sintéticas permanecem no directório privado temporário durante a execução. Não publicar essa pasta. Para o teste da interface, disponibilizar `playwright-core` e Chromium, indicando `SUECA_PLAYWRIGHT` e `SUECA_CHROMIUM` se estiverem fora da instalação por defeito.

```powershell
npm run local:prepare
npm run local:controls
npm run local:realtime
npm run local:browser
npm run local:full
npm run local:deadline
npm run local:recall
npm run local:evidence -- 1000
npm run gli:verify -- docs/gli/evidencias/movel
npm run local:stop
```

Executar as fases em sequência, verificando o resultado de cada uma. A última ordem encerra e descarta apenas a instância identificada, os seus volumes e os ficheiros de sessão. O verificador acima compara a recolha entregue com os ficheiros presentes. Para conferir uma nova recolha, substituir o caminho pela pasta emitida pelo comando anterior. A amostra de jogo aleatória varia por execução. Os testes mostram resultados agregados na consola. Para arquivar outra execução, guardar a saída JSON de cada teste separadamente com nova data.

A [prova de restauro](../../tests/local-restore.cjs) e os ensaios de motor requerem PostgreSQL nativo ou os [binários portáteis](../multiplayer-capacidade.md). Executar `npm run test:restore`, `npm run test:capacity` e `npm run test:offers` independentemente da instância Supabase.
