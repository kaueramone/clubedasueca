# Recuperação da aplicação e da configuração

## Resultado com a nova página inicial e o controlo de sessão

Em 30 de dezembro de 2026, às 10h55m04 UTC, os [17 pedidos HTTP](evidencias/recuperacao-aplicacao.json) passaram no commit `80b9193dc02bf04062407d010192aceebfcff4c6`, com os últimos ajustes da animação de cartas. As cinco páginas privadas devolveram **HTTP 307 para `/login` com `no-store`**. O [controlo da sessão](../../src/lib/supabase/middleware.ts) passou a redireccionar antes da renderização. A resposta anónima da administração deixou de incluir os rótulos detectados na revisão anterior.

A reconstrução utilizou Node.js 24.22.1 e Next.js 16.5.3. Os 315 ficheiros de origem e os 20 nomes de configuração conferiram. Foram inventariados 285 ficheiros de saída. O marcador de segredo fictício esteve ausente dos 80 ficheiros estáticos e das 17 respostas. Nenhuma tentativa externa foi detectada pelo controlo em Node. As oito páginas e variantes públicas responderam com 200, o domínio desconhecido com 404, os dois pedidos internos sem autorização com 401 e o correio desactivado com 503.

| Exportação | Instalação | Compilação | Desde o início até à primeira resposta | Desde o início até ao fim das verificações |
|---|---|---|---|---|
| 0,976 s | 38,140 s | 34,068 s | 75,254 s | 75,623 s |

### Resumos SHA-256 da nova versão ensaiada

```text
8dd7b04761401e0807eef95453dc7a7e5c0004f7cf07a00994354820e2a6d750  origem
4facb252e2d531180a5ea0f0bd08ebae3cad40b128be88df0f11b8172b919399  compilação
```

## Comparação com a revisão anterior

Às 10h46m36 UTC do mesmo dia, a reconstrução da árvore Git `5ea3befad4f91a9a9202aaba66d210d251d1410d` do commit `6e3f666a8779a47cbf812a8bc51d98b60ab1cdc9` passou nos 17 pedidos HTTP, com uma observação sobre a página administrativa. O ensaio utilizou Node.js 24.22.1 e Next.js 16.5.3 em modo de produção, com configuração de teste. Nenhuma tentativa de ligação externa foi detectada pelo controlo em Node.

| Medição | Resultado observado |
|---|---|
| Material de origem | 305 ficheiros do Git, conferidos antes e depois da compilação. As 20 referências à configuração coincidiram com o inventário. |
| Instalação | Dependências recuperadas do cache local em 39,594 s. A exportação demorou 0,719 s. |
| Compilação | 32,466 s. Inventário de 288 ficheiros de saída, dos quais 80 estáticos. O marcador de segredo não apareceu nesses 80 ficheiros nem nas 17 respostas verificadas. |
| Tempo desde o início | Servidor a responder aos 74,202 s. Verificações concluídas aos 74,546 s. |
| Oito pedidos públicos | HTTP 200 nas três variantes da página inicial, login, registo, privacidade, regulamento e confirmação de recuperação com identificador fictício. |
| Cinco pedidos sem sessão | Painel, carteira, segurança, apoio e administração devolveram HTML em fluxo com ordem de redireccionamento para `/login` e `no-store`. |
| Quatro recusas | Domínio desconhecido recebeu HTTP 404. Os pedidos de agendamento e comunidade sem autorização receberam 401. O envio de correio desactivado devolveu 503. |

O primeiro arranque foi interrompido porque o filtro de rede bloqueava até a identificação do endereço numérico local. A versão corrigida admite essa consulta sem procurar nomes externos. Na tentativa seguinte, o teste esperava exclusivamente uma resposta 307. A aplicação devolveu 200 com a instrução de redireccionamento do Next dentro do HTML. O verificador confere o destino exacto e a proibição de armazenamento nos dois caminhos.

**Observação na revisão anterior.** O corpo de `/admin` sem sessão ainda continha textos estáticos da vista de indicadores indisponíveis. O teste detectou os rótulos e confirmou a mensagem de indisponibilidade, mesmo com a instrução de regresso ao login. Às 10h49m49 UTC, o ensaio intermédio da árvore `0a7e1211bc4d917680f10e9cea05ce01cd66d3aa` confirmou a correcção em 92,952 s. A repetição das 10h52 UTC confirmou os mesmos 17 resultados depois dos ajustes visuais. A [verificação adicional em Chromium](../../tests/club-landing-browser.cjs) percorreu as três vazas, a pontuação, a repetição do desafio e as perguntas frequentes em sete larguras de 320 a 1440 píxeis. Incluiu teclado, toque simulado e a preferência por movimento reduzido. O [ensaio físico](dispositivos/README.md) continua pendente.

### Resumos SHA-256 desta execução

```text
ee888051451dac77899f00490b5d5791b3f009efba0fb1c0ebf8c0b3071bcc04  origem
8cbaae08a4d9b2b17e873b2da0f7bb3e71918ece4fbcc965907a7f01ff495cbb  compilação
```

## Repetir a reconstrução local

Usar uma revisão Git de confiança, Node.js 24 com npm, Git e tar. É necessário que o cache local do npm contenha os pacotes da revisão e da plataforma. A ausência de um pacote interrompe o ensaio. Não se usa um projecto da Vercel, base de dados, Docker, credencial de conta ou serviço de correio.

```powershell
node tests/gli-app-restore.cjs
```

O [ensaio](../../tests/gli-app-restore.cjs) lê o commit actual. Para verificar outra revisão, indicar como único argumento o identificador completo de 40 caracteres de um commit ou árvore Git local. Para testar o conteúdo já preparado no índice sem criar um commit, usar o comando abaixo. Alterações por preparar ficam de fora. Guardar a saída JSON de cada execução separadamente, identificando o operador, a revisão do verificador e a data UTC. Conservar também as falhas.

```powershell
$tree = git write-tree
if ($LASTEXITCODE) { exit $LASTEXITCODE }
node tests/gli-app-restore.cjs $tree
```

1. Exporta do Git `src`, `public`, os dois manifestos npm e a configuração de Next, TypeScript, Tailwind e PostCSS. Compara os ficheiros com os objectos do Git. Confere as referências literais `process.env.NOME` no código TypeScript e JavaScript de `src` com o inventário abaixo. Referências indirectas, definições do alojamento e fornecedores exigem verificação à parte.
2. Cria uma pasta temporária, instala as dependências pelo ficheiro de bloqueio com `npm ci --offline --ignore-scripts` e executa `next build --webpack` com definições fictícias. O mecanismo de simulação de fontes do Next usa CSS local. Não se editam componentes nem se reutilizam `.next`, `node_modules` ou ficheiros de ambiente da aplicação.
3. Confere novamente os ficheiros de origem. Calcula um resumo SHA-256 dos ficheiros de servidor e estáticos e procura nos ficheiros públicos gerados um marcador aleatório usado como segredo fictício. O resumo identifica a execução individual. O Next pode gerar identificadores diferentes noutra compilação.
4. Executa `next start` em 127.0.0.1 numa porta temporária. Um [controlo nos processos Node](../../tests/gli-app-restore-guard.cjs) recusa ligações TCP para outros destinos e resolução de nomes externos. O teste utiliza pedidos HTTP locais sem seguir redireccionamentos. Não executa scripts de terceiros num navegador. O controlo em Node não isola binários nativos ao nível do sistema operativo.
5. Testa o acesso inicial, a declaração de menoridade e a entrada de adulto, páginas públicas e redireccionamentos privados. Confere cabeçalhos, rejeição de um domínio desconhecido e protecção dos três pontos de integração. Pesquisa o marcador nas respostas e cabeçalhos. Encerra o servidor e elimina apenas a pasta temporária criada pelo ensaio.

## Inventário para custódia

Guardar em local independente e com acesso restrito o titular, o suplente, a origem autorizada da configuração, o ambiente, a data da última revisão, a versão e a referência de recuperação de cada item. Nunca transcrever chaves, códigos de recuperação, conteúdo de mensagens, documentos ou ficheiros de ambiente para este relatório. Registar o resultado de cada teste e quem validou a reposição.

| Componente | Referências e elementos a recuperar | Confirmação em ambiente isolado |
|---|---|---|
| Código e Vercel | Cópia independente do Git, commit aprovado, ficheiro de bloqueio e pacotes por plataforma. Registar equipa, projecto, repositório, ramo, raiz, versões, comandos, regiões, limites, protecções, integração Git e implantação anterior. `NODE_ENV`, `PLATFORM_MODE`, `VERCEL_URL`, `VERCEL_PROJECT_PRODUCTION_URL`. | Comparar a configuração efectiva com a aprovada. Confirmar o destino de cada ambiente, os endereços autorizados e a ausência de pagamentos reais. A pausa de entradas precisa de confirmação na base. |
| Domínios e DNS | Registador, acesso de emergência, renovação, servidores autoritativos, exportação da zona incluindo TTL, DNSSEC quando aplicável, certificados, endereços canónicos, aliases e redireccionamentos. `NEXT_PUBLIC_BASE_URL`. | Conferir raiz e www dos domínios aprovados com a [lista de hosts](../../src/lib/allowed-host.ts) e as [origens de recuperação](../../src/features/auth/recovery.ts). Validar TLS, destino do callback e ausência de redireccionamentos para terceiros. |
| Supabase | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Configuração Auth, MFA, URLs de retorno, SMTP ou hook, publicações, políticas, permissões e ficheiros de armazenamento. | Verificar [catálogo](preflight.sql), [rotinas](verificar-rotinas.sql), identidade e reconciliação. Manter `private` e `dashboard_internal` fora da API. A chave privilegiada pertence apenas ao servidor. |
| Acesso | `TURNSTILE_SECRET_KEY` e chave pública do widget em [use-turnstile.ts](../../src/components/auth/use-turnstile.ts). Domínios aceites pelo fornecedor. Dependência HTTPS do Pwned Passwords. | Ensaiar registo e redefinição com respostas simuladas, incluindo indisponibilidade. Validar o segundo factor do administrador e o acesso de emergência. |
| Correio | `AUTH_EMAIL_HOOK_ENABLED`, `AUTH_EMAIL_VERIFIED_DOMAINS`, `SEND_EMAIL_HOOK_SECRET`, `RESEND_API_KEY_PT`, `RESEND_API_KEY_MZ`. Modelos, remetentes, assinaturas, estados de verificação, SPF, DKIM, DMARC e MX. | Conferir os dois [domínios de envio](../../src/features/auth/email.ts) e o segredo partilhado com o emissor. Manter o hook desligado até ensaiar a assinatura, os destinos de teste, a prevenção de duplicados e as ligações de recuperação. Evitar envio duplo por SMTP e hook. |
| Prazos | `CRON_SECRET` e referências do Vault `app_base_url` e `app_cron_secret`. Agendamentos, proprietário, cadência, última execução, relógios e alarmes. | Confirmar que apenas um agendador autorizado chama `/api/games/tick`. Conferir resultados, atrasos e ausência de duplicados com mesas fictícias. |
| Comunidade | `NEXT_PUBLIC_BOT_USER_ID`, `COMMUNITY_WEBHOOK_SECRET`, referência `app_community_webhook_secret`, `ANTHROPIC_API_KEY`, `COMMUNITY_CLAUDE_MODEL`, `GROQ_API_KEY`. | Conferir o destino de `/api/community/respond` fixado no [SQL histórico](../../supabase/migrations/20261010110030_community_webhook_vault_auth.sql). Impedir chamadas da réplica ao serviço publicado. Validar assinatura de acesso e repetição com dados simulados. Manter fornecedores opcionais desligados durante o restauro. |

As variáveis públicas são incorporadas na compilação quando referidas pelo cliente. Uma alteração de destino exige nova compilação e nova verificação do que chega ao navegador. A listagem é derivada do código e não comprova a existência de cópias nem a configuração de qualquer conta.

## Procedimento de continuidade

1. **Preservar a origem.** Operações regista a hora, impacto, último estado confirmado, mesas em curso e decisões de acesso. Guarda provas e identifica cópias independentes. Não remover domínios, repor saldos, alterar segredos activos ou reexecutar migrações antigas para testar a recuperação.
2. **Recuperar em separado.** Identificar uma versão de aplicação compatível com a base, seguindo o [histórico da publicação](publicacao-beta.md) e a [revisão dos privilégios](seguranca-e-hora.md). Manter o destino fora do tráfego público, sem remetentes, agendadores ou integrações a apontar para produção. Conferir as cópias de Auth e armazenamento e restaurar a base até ao ponto aprovado. Reconciliar a actividade posterior, incluindo pausas e créditos. Confirmar que as ligações e permissões diferenciam a origem e o destino antes de executar qualquer escrita de teste.
3. **Validar antes de reabrir.** Exigir revisão por Operações e Segurança do inventário e dos acessos. Verificar os [prazos e recibos](websockets.md), a [autenticação e apoio](ensaio-automatizado.md), a hora de referência, os alertas e a recuperação de sessões. Usar destinatários de teste e integrações controladas. Documentar custo e capacidade disponíveis antes de activar qualquer serviço externo.
4. **Decidir a retoma.** Só encaminhar tráfego mediante autorização e depois de reconciliar movimentos, acessos e integrações. Guardar a implantação anterior e o mapa de DNS. Se uma verificação falhar, manter o destino isolado. Uma versão ainda dependente da chamada antiga de jogada não serve de alternativa após a migração de turnos. Nunca retroceder a base para acompanhar uma reversão do site. Reconciliar escritas entretanto recebidas e confirmar um único executor de tarefas antes da reabertura.

## Limites para a avaliação

Este ensaio cobre a reconstrução de código e o acesso HTTP sem sessão. Complementa a [recuperação pontual local](recuperacao-verificada.md) e o [restauro de Auth, PostgreSQL e Storage](infraestrutura-restauro.md). No serviço alojado, faltam a demonstração de cópias independentes, a reposição conjunta de Auth, MFA e objectos, a recuperação dos acessos aos fornecedores, o ensaio de DNS, TLS e entrega de correio, os alertas recebidos e a validação de [objectivos de perda e indisponibilidade](decisoes.md). Os tempos observados não estabelecem compromissos de serviço nem aprovação do laboratório.
