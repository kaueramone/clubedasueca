# Reconstrução e comparação do esquema

Em 30 de dezembro de 2026, duas instalações independentes em PostgreSQL 17.12
coincidiram nos 16 grupos. **13 dos 16 grupos coincidiram com o catálogo
alojado. A paridade integral continua pendente.** O [resultado agregado](esquema-local.json)
regista a revisão do código, as impressões SHA-256, as contagens e as divergências.
Esta prova complementa o [restauro local da infraestrutura](infraestrutura-restauro.md).
Só compara metadados. O ensaio de recuperação de um backup real do fornecedor continua em aberto.

## Resultados

| Grupo | Resultado |
|---|---|
| Estrutura | Coincidem 50 relações com as opções de RLS, 376 colunas, 186 valores por omissão, 160 restrições, 126 índices, 15 tipos enumerados e 2 vistas. |
| Acesso | Coincidem as 79 políticas da aplicação, as 8 de Storage e 147 combinações de relação e papel. |
| Integrações | Coincidem 3 triggers da aplicação em Auth e 8 entradas da publicação Realtime. |
| Contratos | Coincidem os 124 contratos de rotinas, incluindo argumentos, retorno, modo de segurança e configuração local. |
| Definições | 119 de 124 impressões individuais coincidem. Ver análise abaixo. |
| Execução | As 124 rotinas coincidem para `anon`, `authenticated` e o atributo `SECURITY DEFINER`. A verificação de `EXECUTE` devolve verdadeiro apenas no alojado para `service_role` em 34 casos. |
| Triggers da aplicação | Um dos dez estados difere. O webhook do chat está activo no alojado e deliberadamente desactivado no ensaio. A comparação agregada também inclui a definição de cada trigger. |

O histórico alojado contém 22 registos. Conferem os três marcadores de identidade,
a revisão de segurança, o MFA, o lançamento agrupado e o isolamento de rotinas.
O lançamento agrupado encontra-se entre o MFA e o isolamento. A contagem por si só
não permite inferir que cada instrução de cada migração foi executada.

### Diferenças nas rotinas

Uma revisão textual complementar comparou quatro definições previamente verificadas
quanto a conteúdo sensível com as migrações 095, 097 e 098. As quatro impressões
SHA-256 de origem conferiram com o diagnóstico por rotina. Os textos externos
ficaram fora do repositório e nunca foram executados. Ao comparar as sequências
de elementos dos corpos PL/pgSQL, preservaram-se literais e operadores e
ignoraram-se espaços entre elementos e comentários de linha.

- `private.process_play_card` tem os mesmos 968 elementos, `public.expire_stale_games`
  os mesmos 258 e `dashboard_internal.touch_last_seen` os mesmos 22.
- Em `public.expire_owner_inactive_games` a versão alojada omite a chave `stake`
  e o valor da entrada na auditoria `expire_game`. O restante corpo coincide,
  incluindo o reembolso. A [correcção de auditoria](../../supabase/maintenance/owner-expiry-audit.sql)
  passou no [ensaio local de expiração](evidencias/auditoria-expiracao.json) e não foi instalada na origem.
- A definição de `public.trigger_turn_watchdog` tem uma impressão diferente.
  A verificação suplementar de metadados confirmou referências ao Vault, ao URL
  base, ao segredo do agendador, ao método POST, à autorização Bearer e à rota
  de prazos, sem URL HTTP literal. Os papéis anónimo e autenticado não podem
  executar a rotina directamente. Não lemos os valores das chaves. A equivalência
  funcional exige validação da integração no ambiente de recuperação.

O ensaio conserva as diferenças de permissões e do webhook. Antes de usar um
destino recuperado, rever os privilégios necessários do serviço, os agendamentos,
as credenciais e os destinos autorizados. O resultado de `has_function_privilege`
mede a permissão na rotina, sem demonstrar acesso pela API ou pelo esquema.

## Procedimento local

Usar a revisão indicada no relatório para os ficheiros de origem e os utilitários
desta pasta. Instalar as dependências do projeto. Disponibilizar PostgreSQL 17 com
`pgcrypto` e `uuid-ossp` no PATH ou definir `PG_BIN` para a pasta dos binários.
O executor cria cada cluster temporário em `127.0.0.1`, com porta dinâmica
e palavra-passe descartável, e encerra-o no fim. Nenhum URL de base é solicitado.

```sh
node tests/gli-schema.cjs
```

A primeira instalação usa a ordem histórica de `tests/database-schema.cjs`,
incluindo as três migrações de identidade preservadas nas fixtures. A segunda
parte do MFA e instala as 17 migrações de participação e suporte num único
bloco, seguido da migração de isolamento. As duas instalações recebem o mesmo
complemento local em `tests/gli-schema-extra.cjs`. Os valores em
`baselineCounts` foram medidos antes desse complemento.

- A tabela de páginas segue a versão de `050_cms.sql` em `3bbd252`,
  incluindo os efeitos de 108 e da revisão de segurança. A coluna móvel dos
  banners vem de 089.
- As três políticas de leitura de jogos, jogadas e participantes e o RLS
  de cinco tabelas privadas reproduzem metadados históricos observados.
  Este complemento existe apenas no ensaio e mantém as políticas originais.
- As definições de expiração, presença, vigilância de turno e webhook vêm
  das migrações no Git. O ensaio exclui agendamentos, chamadas externas,
  provisionamento de segredos e activação do webhook.

O controlo negativo altera sete grupos numa transacção local e confirma a
reposição integral após `ROLLBACK`. Outro controlo muda a ordem de uma
migração sintética e verifica que o diagnóstico acusa a diferença.

## Comparação com exportações autorizadas

Cada consulta é um único `SELECT`. A comparação principal usa
[esquema.sql](esquema.sql) com `public` visível e os esquemas
`private` e `dashboard_internal` fora do caminho de pesquisa. O resultado
é um array JSON com 16 linhas, sem dados da aplicação nem código. Guardar os
resultados de diagnóstico só em área de trabalho autorizada, fora do Git.

| Consulta | Ficheiro local em `output/gli/` |
|---|---|
| [Impressões agregadas](esquema.sql) | `esquema-alojado.json` |
| [Marcadores](esquema-migracoes.sql) | `esquema-migracoes-alojado.json` |
| [Permissões](esquema-detalhe.sql) | `esquema-detalhe-alojado.json` |
| [Políticas](esquema-politicas.sql) | `esquema-politicas-alojado.json` |
| [Estados e impressões](esquema-variacoes.sql) | `esquema-variacoes-alojado.json` |

```sh
node tests/gli-schema.cjs --compare output/gli/esquema-alojado.json
node tests/gli-schema.cjs --compare output/gli/esquema-alojado.json --diagnostics
```

O primeiro comando requer apenas a primeira linha da tabela. O segundo usa
as cinco exportações. O código de saída é 0 para sucesso, 1 para falha do ensaio
ou da validação dos ficheiros e 2 para divergência detectada. Nesta medição,
o ensaio local terminou com 0 e a comparação com diagnóstico terminou com 2.
O [inventário de nomes](esquema-nomes.sql) e os modos locais `--names`,
`--details`, `--variants` e `--policies` servem para investigar diferenças.

O âmbito inclui os objectos de aplicação em `public`, `private` e
`dashboard_internal` e os pontos de integração indicados na tabela.
Ficam de fora os dados, ficheiros, segredos, configuração dos serviços,
propriedade de objectos, permissões por coluna, extensões geridas e a operação
real de Auth, Storage, Realtime e agendadores.
