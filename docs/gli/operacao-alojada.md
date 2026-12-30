# Continuidade dos serviços alojados

**30 de dezembro de 2026 · Demonstração com créditos fictícios · Restauro integral por comprovar**

A versão servida pela Vercel correspondia ao commit `0cad016970ea9c5423b5b8c299915952474d5f30`. A equipa consultou a produção em leitura. Não criou uma segunda instância alojada, não reverteu a publicação, não alterou a base, não abriu documentos privados nem enviou mensagens. Os ensaios com escritas decorreram apenas em ambientes locais descartáveis.

## Resultados observados

| Componente | Resultado verificável | Limite da prova |
|---|---|---|
| GitHub e Next.js | A [recuperação do código publicado](evidencias/origem-alojada.json) partiu de uma cópia nova da `main` num directório vazio e verificou o Git, 315 ficheiros de origem e 17 respostas HTTP. Levou 99,010 s incluindo a transferência. | Usou o cache local de dependências, tipos de letra simulados e configuração fictícia. O serviço de produção manteve-se disponível. |
| Vercel | [Projecto Hobby](evidencias/operacao-alojada.json) com a versão publicada e a anterior prontas. Domínio principal atribuído à versão esperada. Constavam os 16 nomes de configuração seleccionados para a aplicação. | Não foram lidos os valores, comprovada a custódia das chaves ou desviados pedidos para outra implantação. |
| DNS e TLS | [9 domínios e 11 respostas HTTP 200](servico-publico.md) com certificados válidos. | Falta restaurar a zona a partir de uma cópia independente, testar a renovação e a comutação. |
| Resend | O fornecedor indicou os dois domínios de envio como verificados. Os [10 registos DNS](evidencias/correio-dns.json) coincidiram com os ficheiros. | Falta verificar a entrega de uma mensagem de recuperação numa caixa de teste autorizada, sem duplicação. |
| Supabase | Instância Free saudável em eu-west-1. Foram lidos [27 controlos](preflight.sql), incluindo a presença da variante de identidade. O [comparativo estrutural](esquema.md) identifica os desvios da reconstrução. | A existência das rotinas e dos controlos não comprova o conteúdo dos backups. O aviso nativo sobre palavras-passe comprometidas continua visível. Consultar a [alternativa na aplicação](seguranca-e-hora.md). |
| Contas e saldos | As [44 carteiras de demonstração](evidencias/reconciliacao-alojada.json) conferiram com a soma dos movimentos. Não havia mesas em espera ou em curso. | É uma leitura consistente da origem num instante. Falta comparar origem e destino no mesmo ponto de recuperação. |
| Ficheiros | Os [8 objectos públicos](evidencias/ficheiros-publicos.json) foram lidos por HTTPS, copiados em memória e recuperados sem rede. Os 7 365 149 bytes conferiram em tamanho e SHA-256. A leitura truncada falhou como previsto. | Não se guardou cópia permanente. Os dois objectos privados foram apenas contados por metadados. Falta validar os bytes, permissões e proprietários num destino autorizado. |
| Relógio da mesa | De 11h00 a 11h10 UTC, os três agendamentos registaram 10 execuções bem sucedidas cada, em 10 minutos distintos por tarefa. O histórico HTTP do banco mostrou 10 respostas 200 na janela. | Os números agregados não identificam cada chamada HTTP. Faltam alertas recebidos e reconhecidos, falha do executor e retoma com uma única instância activa. |

### Segundo factor e divergências da base

Na [cópia a frio com MFA](restauro-mfa.md) a origem local foi desligada. O destino recusou a palavra-passe como único meio de acesso administrativo e aceitou o mesmo factor TOTP, com código novo e sem reinscrição. Em 107,772 s terminaram os controlos funcionais, incluindo o download privado por uma conta fictícia autorizada, as recusas a terceiros e a reconciliação. As chaves de cifragem e os factores da produção não foram usados.

As duas reconstruções locais do [esquema](esquema.md) coincidiram nos 16 grupos. A comparação com a origem alojada coincidiu em 13. Conferiram as 50 relações, as 79 políticas de aplicação e os contratos de 124 rotinas. Os três grupos que requerem revisão são o código das rotinas, os privilégios de execução e os gatilhos. A réplica mantém as chamadas externas desligadas de propósito. A reprodução automática de todos os privilégios do serviço não está autorizada por esta medição.

### Sessões e auditoria

A Vercel registou duas mensagens `refresh_token_not_found` na mesma fracção de segundo na página inicial. Não é possível deduzir o número de utilizadores, a causa da perda da sessão ou uma falha no restauro a partir da contagem. O [teste de sessão](../../tests/gli-session-expiry.cjs) reproduziu a resposta 400 do serviço de autenticação em memória. Em [seis casos](evidencias/sessao-expirada.json) o cliente emitiu duas mensagens por tentativa. O middleware eliminou o cookie caducado, preservou a declaração de idade e redireccionou as páginas privadas. Não houve nova tentativa depois da limpeza. [Códigos de erro de Auth](https://supabase.com/docs/guides/auth/debugging/error-codes)

A rotina de encerramento por inactividade do anfitrião no serviço alojado não inclui o valor da entrada no evento de auditoria. A [proposta de correcção](../../supabase/maintenance/owner-expiry-audit.sql) actua sobre novos eventos. A [reprodução local](evidencias/auditoria-expiracao.json) demonstrou dois reembolsos, um por participante, uma outra mesa intacta e um único evento de expiração com o valor. Passaram as verificações de reversão, repetição e recusa de formas inesperadas. **A proposta não foi aplicada na produção.** Não preencher registos antigos por inferência.

## Ensaio integral ainda necessário

1. **Definir o alcance.** Operações e segurança identificam quem pode aceder à cópia e ao destino, tempo máximo de retoma e perda máxima admissível. Registar o último ponto consistente, a versão do código, a linha de migrações e os limites gratuitos disponíveis. Não usar dados privados no Git, em pastas sincronizadas ou em anexos de conversa.
2. **Proteger a cópia.** Confirmar a existência de cópia independente e cifrada da base, Auth, factores, objectos privados e configuração. Conservar as referências às chaves e o acesso de emergência por um canal separado. O [Supabase recomenda exportações próprias no plano Free](https://supabase.com/docs/guides/platform/backups). Uma exportação da base não contém os bytes de Storage. O [procedimento oficial de transferência](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) separa configuração, chaves e ficheiros.
3. **Isolar o destino.** Preparar uma instalação sem tráfego público ou credenciais de produção, com envio de correio, integrações, tarefas e webhooks externos desactivados. Verificar os endereços antes de restaurar. Uma cópia local de dados sintéticos não aprova a recuperação do fornecedor.
4. **Restaurar e medir.** Repor o catálogo e os dados até ao ponto escolhido. Repor objectos e políticas, conferir contagens, integridade e permissões, testar login e segundo factor de uma conta de ensaio. Confirmar que outra conta não consegue ler o mesmo objecto privado. Comparar [catálogo](esquema.sql), [tarefas](operacao-alojada.sql) e [reconciliação](reconciliacao-alojada.sql). Comparar os registos ao nível de cada operação em ambiente protegido antes de aceitar o destino.
5. **Exercitar a retoma.** Em endereço de teste, validar recepção de correio e alertas, DNS, TLS e recuperação das mesas. Garantir exactamente um executor dos prazos, registar a última escrita preservada, as diferenças e os tempos reais. O [rollback da Vercel no Hobby](https://vercel.com/docs/deployments/instant-rollback) só permite voltar à implantação de produção imediatamente anterior. Não repõe a base nem os ficheiros.
6. **Decidir e encerrar.** Documentar recusas e desvios, obter a revisão independente e registar a decisão de retoma. Sem autorização de comutação, conservar a origem activa e o destino isolado. Remover as cópias de ensaio de acordo com a retenção aprovada. Não converter medições locais em limites contratuais.

O [catálogo GLI](https://gaminglabs.com/gli-standards/) e os pontos A.3.5 e A.3.6 da [GLI-19 v4.0](https://gaminglabs.com/wp-content/uploads/2026/12/GLI-19-v4.0-Standards-for-Interactive-Gaming-Systems.pdf) orientam o tratamento da informação pessoal e a continuidade dos registos no âmbito aplicável. A aplicabilidade e a edição final continuam por confirmar com o laboratório e a autoridade. O perfil de créditos fictícios não demonstra operação monetária.

## Verificação sem contactar fornecedores

Na raiz do projecto, executar `node tests/gli-hosted-readiness.cjs`. O verificador confere as amostras arquivadas e onze casos negativos. Um resultado satisfatório não autoriza comutação nem certificação. Para reproduzir a sessão expirada usar `node tests/gli-session-expiry.cjs`. Para a expiração de mesas usar `node tests/gli-owner-expiry.cjs` com as dependências do PostgreSQL descartável.

Uma nova medição de origem exige o commit confirmado na Vercel e no GitHub. `node tests/gli-origin-restore.cjs --fetch <commit>` recusa uma revisão remota diferente ou fontes que não coincidam com a referência revista. A actualização da referência exige uma nova revisão.

O [verificador de ficheiros públicos](../../tests/gli-storage-public.cjs) admite apenas os dois contentores públicos já conferidos. A opção `--live <referência-do-projecto>` recebe pelo stdin uma lista temporária de objectos com `bucket`, `name`, `etag` sem aspas internas e `size` em bytes. Obter apenas metadados de contentores com `public=true` e transmitir por memória. Não guardar a lista ou chaves de acesso. Há um limite interno de 16 objectos e 10 MiB por execução. Para testar sem rede, omitir os argumentos.
