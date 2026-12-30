# Recuperação local de um segundo factor já inscrito

Este ensaio complementa a [cópia a frio de PostgreSQL, Auth e Storage](infraestrutura-restauro.md). O objectivo é confirmar que, depois de restaurar o serviço, a conta administrativa fictícia só recupera o acesso se apresentar o factor que já tinha inscrito na origem.

## Resultado de 30 de dezembro de 2026

**O mesmo TOTP foi aceite no destino sem nova inscrição.** Na [prova local](evidencias/restauro-mfa.json), tanto na origem como no destino, a conta administrativa conseguiu iniciar sessão com palavra-passe a nível AAL1, mas não conseguiu consultar os dados de participação. Só o segundo factor autorizou o acesso a nível AAL2. A nova autenticação ocorreu numa janela de tempo posterior. Não havia sessões antes de copiar a origem, antes das entradas no destino ou depois de terminar as sessões no destino.

| Marco desde o início da cópia | Segundos |
|---|---:|
| Cópia e comparação dos volumes | 46,418 |
| Arranque e validação da nova instância | 102,310 |
| Três entradas por palavra-passe | 102,601 |
| Conteúdo privado conferido e duas recusas | 102,694 |
| Entregas, conciliação e segundo factor verificados | 107,772 |

A medição começou às 11h17m47 UTC, após a criação das contas, a inscrição inicial e o encerramento das sessões. O relatório terminou às 11h19m50 UTC, após a confirmação final de sessões e arquivos. O tempo funcional exclui estas últimas verificações.

Passaram os 27 controlos do catálogo. O titular recuperou os 65 536 bytes do ficheiro privado. A mensagem chegou uma vez ao remetente e ao destinatário e nunca à terceira conta. Só o titular recebeu a actualização de saldo. A mesa em espera foi cancelada uma vez com reembolso de dez créditos. A conciliação confirmou cinco movimentos, 300 créditos, zero mesas abertas e zero divergências.

Esta execução utilizou as imagens já disponíveis e uma cópia local do CLI 2.81.3 com o resumo esperado. Depois de guardar a prova, confirmámos a remoção dos dois conjuntos de contentores, volumes e redes e da pasta temporária do ensaio. As quatro portas ficaram livres.

Para conferir a prova arquivada sem rede, usar `node tests/gli-infra-mfa-verify.cjs`. O [verificador](../../tests/gli-infra-mfa-verify.cjs) recusa cinco alterações simuladas ao resultado. Os casos cobrem troca de factor, reinscrição no destino, sessão herdada, acesso antecipado e falta de autorização após o segundo factor.

## Método

1. A origem descartável recebe três contas de teste. Na terceira, o ensaio activa o papel administrativo. Com o primeiro factor, a sessão deve indicar `aal1`, a função `is_admin` deve devolver falso e a consulta de participação administrativa deve negar o acesso.
2. O [autenticador local](../../tests/gli-infra-mfa.cjs) inscreve um único TOTP na origem. Guarda a informação necessária na memória do processo, fora dos volumes do servidor. Depois do desafio, exige `aal2`, a confirmação do papel administrativo e os três registos fictícios de participação.
3. As três contas terminam a sessão. O programa confirma que existem zero sessões e um único TOTP verificado. O [ensaio de infraestrutura](../../tests/gli-infra.cjs) pára a origem, confere os arquivos de dados e inicia o destino em volumes e portas diferentes.
4. Antes de iniciar sessão, o destino deve ter zero sessões e um TOTP verificado. As três contas voltam a entrar com palavra-passe. A terceira continua com os direitos de um jogador comum enquanto se conferem o ficheiro privado, o histórico da mensagem e as notificações de saldo.
5. O verificador confere em memória que o único factor listado para essa conta é o original e está verificado. Com `aal1`, a próxima etapa indicada pelo serviço tem de ser `aal2`. A consulta administrativa continua vedada. O autenticador responde a um novo desafio, numa janela de tempo posterior, sem reinscrição. O serviço tem de conceder `aal2` e permitir a consulta. No fim, o programa encerra as sessões e confere que o factor permanece inscrito.

## Repetir em isolamento

Usar somente duas instâncias descartáveis próprias, os [pré-requisitos locais e a sequência de limpeza](infraestrutura-restauro.md#como-reproduzir), a imagem local de GNU tar e o CLI 2.81.3. Confirmar a disponibilidade das portas 56741, 56742, 56841 e 56842 em 127.0.0.1 e dos nomes dos projectos. Não reutilizar uma base que tenha recebido contas de outro teste.

1. Executar `npm run local:start-mfa` e definir `SUECA_LOCAL_DIR` com a pasta indicada. Para repetir sem obter programas ou imagens, confirmar antes que o CLI da versão prevista está no PATH do Linux e que as imagens estão disponíveis localmente.
2. Executar `node tests/local-supabase.cjs prepare` uma vez e depois `node tests/gli-infra.cjs --mfa`. Não executar antes a variante sem a opção. Conservar a saída agregada da nova execução separadamente. Não guardar arquivos dos volumes, códigos, chaves, sessões ou respostas de autenticação no repositório.
3. Depois de confirmar o resultado, executar `node tests/gli-infra.cjs clean` para o destino e os arquivos. Só depois usar `npm run local:stop` para a origem. Em caso de interrupção, confirmar a propriedade e os identificadores dos recursos que chegaram a ser criados antes de qualquer limpeza. Não usar limpezas globais.

## Limites

A origem pára de forma controlada. Os dois projectos, o processo autenticador e a cópia estão no mesmo computador. O teste não abrange o domínio alojado, uma região perdida, a substituição de um telemóvel, perda do autenticador, recuperação de chaves de cifra por outro operador ou preservação de uma sessão activa. A [verificação de segundo factor no navegador](ensaio-automatizado.md) é independente. O tempo desta execução não estabelece um objectivo de recuperação.
