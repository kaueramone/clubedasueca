# Suspensão de entradas e elegibilidade

A [prova de 29 de dezembro de 2026 às 22h14 UTC](evidencias/continuidade/acesso.json) passou em PostgreSQL 17.12 descartável e, para a variante documental, em PGlite. Foram usados dados fictícios e papéis SQL locais. A prova de suspensão abrange a autorização de novas entradas e de créditos na demonstração. O tratamento de partidas em curso, o cancelamento administrativo e a compensação por interrupção continuam sujeitos a decisão do operador e revisão do laboratório.

## Corrida entre a pausa e a entrada

Antes da correcção, uma experiência local reteve a mesa, iniciou uma entrada por outra ligação e confirmou a espera com `pg_blocking_pids`. Uma terceira ligação conseguiu gravar `paused` antes de libertar a mesa. Mesmo assim, o pedido à espera entrou e o saldo passou de 100 para 90 créditos. Esta observação preliminar foi feita no PostgreSQL descartável às 22h11 UTC. O JSON ligado acima regista apenas a execução posterior à correcção.

A [migração](../../supabase/migrations/20261229222000_serialize_beta_pause.sql) usa `FOR SHARE` na leitura da configuração por `private.require_beta()`. Outras admissões podem avançar em paralelo. Uma mudança de modo aguarda o fim das operações que já receberam autorização. O início efectivo da pausa corresponde à confirmação da transacção que altera o modo.

| Ordem observada no servidor | Resultado após a correcção |
| --- | --- |
| Uma entrada autorizada aguarda a mesa e depois chega a pausa | A pausa aguardou a transacção de entrada. Outra consulta autorizada em paralelo manteve a mesma proposta. |
| A alteração para pausa inicia-se primeiro | Quatro ligações aguardaram a alteração. Criação, entrada directa, convite e aceitação de proposta foram recusados sem débito. |
| Pausa já confirmada | Seis operações de acesso e o envio de novo convite foram recusados. Sair de uma mesa em espera e cancelar outra devolveram os créditos. |
| Regresso a `beta` | O convite e a proposta ainda válidos permitiram entrar. O cancelamento posterior reembolsou os três ocupantes. |

O teste exige uma cadeia observável de bloqueios em ligações PostgreSQL independentes. A alteração de modo é feita pelo proprietário na instância descartável. Uma tentativa do papel de jogador de alterar a configuração foi recusada. Não se ensaiou uma consola operacional de suspensão, gestão de sessões Auth ou emissão de avisos.

## Revalidação da conta

Durante uma autoexclusão de sete dias, três ligações adicionais da mesma conta tentaram entrar directamente, aceitar um convite e aceitar uma proposta. As três aguardaram e foram recusadas após a confirmação da exclusão. Voltar a aceitar os termos e pedir apenas um dia de pausa não encurtou a exclusão original.

Para cada uma de quatro condições, a prova confirmou a recusa de seis operações. As condições foram autoexclusão, versão obsoleta dos termos, idade inferior a 18 anos e conta bloqueada. As operações foram criar uma mesa, entrar directamente, aceitar convite, pedir proposta, aceitar proposta e acrescentar créditos fictícios. Convites e propostas foram emitidos antes da restrição. O teste comparou carteiras, movimentos, mesas, lugares, convites e propostas antes e depois dos pedidos recusados.

Confirmar os termos vigentes, versão `2026-10-11`, permitiu a entrada da conta com versão antiga. Uma pessoa fictícia a um dia de completar 18 anos foi recusada. A data correspondente ao 18.º aniversário foi aceite. As datas foram preparadas em contas de teste pelo proprietário da base.

A saída e o cancelamento em espera continuaram disponíveis com pausa da plataforma e autoexclusão simultâneas. Os oito débitos autorizados tiveram oito reembolsos, conferidos por carteira e mesa. As doze contas recuperaram o saldo inicial de 100 créditos cada e não ficaram mesas abertas.

## Variante de documento de identificação

O [ensaio complementar](../../tests/gli-access-identity.cjs) instalou em memória as três migrações opcionais de identidade antes dos controlos actuais. Sem documento, a pessoa conseguiu usar créditos já existentes para abrir e cancelar uma mesa. **A regra documental actual condiciona apenas o acréscimo de créditos.** A definição de quando exigir identificação para entrar ou receber créditos de boas-vindas continua pendente.

A ausência de registo, a validade terminada, a falta de indicação de fotografia, a idade insuficiente e um nome divergente impediram o acréscimo. Com metadados compatíveis, a pausa da plataforma impediu a operação e a retoma permitiu um único acréscimo de 50 créditos. A autoexclusão voltou a impedir a operação. O ensaio não enviou imagens, não chamou fornecedores e não demonstra autenticidade documental.

Para repetir, executar `node tests/gli-access.cjs` com PostgreSQL 17 disponível em `PG_BIN`, no `PATH` ou através do pacote portátil suportado pelo [instalador local](../../tests/isolated-postgres.cjs). O [programa](../../tests/gli-access.cjs) imprime métricas agregadas e encerra as duas bases. Não requer uma instância Supabase em execução.
