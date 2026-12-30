# Segurança e hora da demonstração

Em 30 de dezembro de 2026 foram conferidos os privilégios do Supabase alojado e a sincronização do computador de homologação. O [registo das medições](evidencias/seguranca-hora.json) identifica a migração e as leituras. Os ensaios de suporte e de recuperação usaram apenas dados fictícios locais.

## Aplicação e base alojada

| Verificação | Antes | Depois |
|---|---:|---:|
| Funções públicas com privilégios do proprietário executáveis por utilizadores autenticados | 29 | 0 |
| Políticas que dependem das funções de consulta de acesso no catálogo alojado | 41 ligações | 41 ligações |
| Tabelas privadas com controlo por linha e sem política explícita | 2 | 0 |
| Avisos nativos sobre palavras-passe comprometidas | 1 | 1 |

A [migração](../../supabase/migrations/20261230102254_isolate_authenticated_routines.sql) preservou os identificadores das funções públicas e os seus argumentos, valores por omissão e tipos de retorno. O invocador entra com os próprios privilégios. As 29 implementações que necessitam de privilégios adicionais estão em `dashboard_internal`. Manter esse esquema e `private` fora dos esquemas expostos pela API. A identidade, a titularidade e o segundo factor continuam a ser verificados pelas rotinas. Os clientes não têm acesso directo às tabelas de pausas ou propostas. No esquema de teste sem o módulo documental, a contagem esperada é 28.

Para conferir, executar com acesso ao catálogo a [consulta de permissões e dependências](verificar-rotinas.sql) e os [27 controlos](preflight.sql). Os 29 pares conferiram e os 27 controlos passaram. A comparação agregada de contas, saldos, movimentos, documentos, jogos, mensagens e auditoria não encontrou diferenças. A [verificação anterior](preflight-participation.sql) fica congelada para reproduzir o histórico da publicação de outubro e dezembro.

A [verificação de palavras-passe](../../src/features/auth/pwned-passwords.ts) aplica-se ao registo e à redefinição pela aplicação. O servidor envia por HTTPS ao [Pwned Passwords](https://haveibeenpwned.com/API/v3#SearchingPwnedPasswordsByRange) só os cinco primeiros caracteres do resumo, pede uma resposta preenchida com entradas adicionais e compara o restante localmente. Não envia a palavra-passe, o resumo integral, o email ou o identificador da conta. Entradas de preenchimento com contagem zero são ignoradas. Em caso de erro ou demora superior a quatro segundos, o utilizador tem de tentar novamente. O login permanece independente desta consulta.

A [opção nativa do Supabase](https://supabase.com/docs/guides/auth/password-security) exige o plano Pro. O alerta continua visível no plano gratuito. As chamadas directas ao Supabase Auth não passam pelas acções da aplicação. Os [testes do cliente](../../tests/pwned-passwords.cjs) usam respostas simuladas. A conectividade externa foi confirmada com um valor aleatório descartável.

## Hora do computador de homologação

O Windows estava atrasado cerca de 111,24 segundos face à Microsoft e à Cloudflare. O serviço de hora do Windows foi iniciado, passou a arranque automático e voltou a indicar uma origem NTP sincronizada. O WSL acompanhou o relógio por Hyper-V sem reiniciar distribuições ou parar outros serviços.

| Origem | Mediana | Desvio absoluto máximo |
|---|---:|---:|
| Microsoft face ao Windows, 5 leituras | 5,182 ms | 15,061 ms |
| Cloudflare face ao Windows, 5 leituras | 2,397 ms | 5,497 ms |
| WSL face ao Windows por Hyper-V | — | 0,010 ms |

Para repetir no Windows com WSL, executar `npm run local:time-reference`. O [verificador](../../tests/gli-time-reference.cjs) é de leitura e usa um limiar interno de 100 ms. Para ensaiar o detector sem rede, executar `node tests/gli-time-reference.cjs --test`. O valor interno não representa um limite aprovado pelo laboratório. Falta comprovar o comportamento após reinício, a supervisão contínua na infraestrutura alojada e a recepção de alertas pelos responsáveis.

## Continuidade e acesso

- O [ensaio local de apoio](ensaio-automatizado.md) verificou nos navegadores o acesso com segundo factor, o sigilo do pedido, a resposta antes do encerramento e a reabertura.
- O [restauro local até um ponto escolhido](recuperacao-verificada.md) recuperou as 49 tabelas e permitiu nova escrita após 8,601 segundos. Os dados pertencem a um único computador. A recuperação conjunta do serviço de autenticação alojado e dos objectos em armazenamento continua por demonstrar.
- O [registo de decisões](decisoes.md) mantém abertas as aprovações do operador, do regulador e do laboratório. A [prova de uma hora](websockets.md) pertence à revisão identificada nesse relatório.
