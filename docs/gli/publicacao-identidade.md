# Publicação da beta com revisão documental

Esta versão mantém os créditos fictícios e o treino. As novas entradas em mesas online e a adição de créditos exigem uma sessão com segundo factor e documento aprovado. Na avaliação, utilizar apenas dados e imagens fictícios. Os documentos anteriores ficam pendentes de análise. O titular não pode aprovar o próprio documento. Para rever o documento de um administrador ou concluir decisões que exijam duas pessoas, garantir que um segundo administrador activou o segundo factor em `/dashboard/security`.

## Correspondência com o histórico alojado

A base de partida já inclui a identidade, [a actualização do multijogador](publicacao-beta.md) e `isolate_authenticated_routines`. Algumas versões alojadas agrupam vários ficheiros e têm datas diferentes. Não reaplicar o histórico local por diferença de datas.

O [gerador](../../supabase/maintenance/identity-release.cjs) verifica a [lista de cinco ficheiros e a soma do SQL ensaiado](evidencias/identidade/reconciliacao.json). A migração alojada `player_protection_identity_and_integrity` corresponde, por ordem, a estes incrementos.

| Ficheiro | Alteração |
| --- | --- |
| `20261230113500_player_limits` | Limites individuais |
| `20261230113600_game_interruptions` | Suspensão e revisão de mesas |
| `20261230113700_fair_play_reports` | Relatórios de integridade |
| `20261230113800_identity_admission` | Aprovação documental e segundo factor |
| `20261230113900_expiry_audit` | Inclusão do valor da entrada no registo de expiração por inactividade do anfitrião |

O resultado de `node supabase/maintenance/identity-release.cjs` em UTF-8 com LF tem SHA-256 `f035d88ecad90c60264f4e2d9f7fbe89c922d03e2886469fae87cf67f69bdf87`. O executor tem de envolver todo o resultado numa única transacção. O gerador remove o par exterior de abertura e fecho do quarto ficheiro para que a confirmação ocorra apenas depois dos controlos finais.

## Verificação e recuperação

Para ensaiar a aplicação a partir do commit local, definir `SUECA_RESTORE_IDENTITY=1` ao correr `node tests/gli-app-restore.cjs`. O teste adicional simula o domínio público com HTTPS nos cabeçalhos, mantendo as ligações em loopback. Na API documental, pedidos anónimos da mesma origem devem receber 401. O envio e a revisão com origens divergentes ou ausentes devem receber 403.

1. Correr `node tests/identity-release.cjs` com PostgreSQL local isolado. O [ensaio](../../tests/identity-release.cjs) reproduz a rotina antiga, uma mesa em espera, uma escrita concorrente e uma falha no controlo final. Confirma a reversão, a correcção da auditoria, os privilégios das sete funções e a recusa de repetição.
2. Conferir os [27 controlos](preflight.sql), [saldos e movimentos](reconciliacao-alojada.sql), agendamentos, isolamento do armazenamento e ausência de mesas abertas. Preparar a aplicação correspondente antes de alterar a base. A interface anterior não permite submeter documentos para revisão.
3. Aplicar o conjunto uma só vez. Se uma mesa abrir ou outra sessão estiver a escrever nas mesas, a transacção recusa a actualização. Aguardar o fim da actividade antes de repetir. Em caso de interrupção da ligação, verificar o histórico e o estado da base antes de qualquer nova tentativa.
4. Publicar a mesma revisão validada. Repetir a reconciliação e os controlos. Conferir o domínio, a política de identificação, o treino, os redireccionamentos privados e a recusa de pedidos anónimos na API de documentos. Não enviar documentos reais nem executar carga no serviço alojado.
5. Se o SQL falhar antes da confirmação, conservar a aplicação anterior. Após a confirmação, corrigir a aplicação mantendo compatibilidade com os novos controlos. Uma reversão isolada da interface pode impedir novas admissões. Preservar registos, limites, decisões e saldos.
