# Restauro físico de uma partida interrompida

O [ensaio local](../../tests/gli-recovery.cjs) passou com PostgreSQL 17.12 nativo, seis contas fictícias e duas pastas temporárias independentes. A [evidência agregada](evidencias/continuidade/recuperacao.json) apoia a revisão de continuidade e recuperação da [matriz GLI](matriz.md). A base ficou acessível **6,171 s** após o pedido de paragem. A primeira jogada após o restauro ficou confirmada aos **6,519 s**.

## Situação no momento da cópia

- Uma mesa já estava liquidada, com 40 jogadas, quatro recibos e uma taxa de 8,00 créditos de demonstração.
- Outra mesa tinha seis jogadas, uma vaza concluída, duas cartas na mesa e 34 nas mãos. Os quatro jogadores tinham 40,00 créditos no pote.
- Uma terceira mesa aguardava jogadores e tinha uma entrada de 10,00 créditos. Havia três propostas de mesa, uma aceite, uma recusada e uma pendente. O conjunto incluía ainda uma mensagem privada e uma mensagem de mesa, ambas sintéticas.

As carteiras somavam 672,32 créditos. As duas mesas abertas retinham 50,00 e a taxa já contabilizada era de 8,00. A soma de 730,32 conferia com os créditos distribuídos.

## Cópia e confirmação

O [auxiliar de PostgreSQL](../../tests/isolated-postgres.cjs) só permite a transferência quando o teste activa `allowColdCopy`. Fechou as ligações e parou o servidor temporário com `pg_ctl`. A origem ficou parada durante todo o restauro. O ensaio copiou o directório completo para uma cópia de segurança e, a partir dela, criou um directório de dados diferente. O destino arrancou sem reinstalar o esquema ou as permissões.

O teste conferiu **1 219 ficheiros**, com 45 423 805 bytes, por caminho relativo e SHA-256. Verificou também os directórios vazios e rejeitou ligações simbólicas. Para testar uma falha de integridade, acrescentou uma quebra de linha ao ficheiro `PG_VERSION` exclusivamente no destino parado. A comparação detectou a diferença. O teste repôs o ficheiro a partir da cópia e exigiu nova correspondência integral antes de iniciar o servidor.

| Marco medido desde o pedido de paragem | Tempo |
|---|---:|
| Servidor restaurado e directório de dados confirmado | 6,171 s |
| Conteúdo, permissões, mãos e contabilidade conferidos | 6,419 s |
| Primeira jogada seguinte confirmada | 6,519 s |

A criação e verificação da cópia consumiram 2,160 s. A transferência para o destino e os testes de integridade consumiram 2,758 s. Estes tempos fazem parte da duração apresentada na tabela.

## O que foi verificado no destino

1. A comparação independente em SQL confirmou 47 tabelas da aplicação e dos esquemas locais de suporte, incluindo sete privadas e 37 registos de auditoria. Também se compararam três papéis, 78 políticas, 98 rotinas, 2 935 entradas de privilégios de coluna e oito entradas da publicação de eventos.
2. Cada jogador viu a própria carteira, o seu recibo e a sua mão. As quatro vistas coincidiram com as anteriores à paragem, incluindo o prazo do turno. Só o remetente e o destinatário viram a mensagem directa. Um utilizador alheio à mesa não viu as mensagens nem os recibos.
3. Antes e depois do restauro, cinco operações foram recusadas. Verificaram-se o acesso de alguém de fora à mesa, a consulta directa de propostas privadas, a escrita em carteiras, o processamento privilegiado de prazos por um jogador e o pedido anónimo de mesa.
4. O servidor rejeitou uma jogada antiga. A repetição das decisões de propostas e do envio da mensagem de mesa não alterou os registos. A proposta pendente foi recusada e o anfitrião cancelou a mesa em espera com devolução da entrada.
5. Os jogadores concluíram as 34 jogadas restantes sem intervenção automática. O ensaio confirmou 80 jogadas em duas partidas terminadas, 120 pontos em cada uma, duas liquidações, oito recibos e nenhuma mesa pendente. A [conciliação](periodo.md) confirmou 714,32 créditos nas carteiras e 16,00 em taxas, com diferença zero.

## Repetir e interpretar

Com Node 24, as dependências do projecto e binários locais de PostgreSQL compatíveis pelo PATH, `PG_BIN` ou `NODE_PATH`, executar na raiz do projecto.

```powershell
node tests/gli-recovery.cjs
node tests/gli-recovery.cjs --evidence
```

O primeiro comando imprime o resultado. O segundo repete o ensaio e substitui a amostra guardada. O teste usa apenas a interface de loopback, uma credencial local efémera e dados sintéticos. Remove as duas instâncias temporárias e a cópia no fim. Nenhum identificador individual, conteúdo de conversa, carta ou credencial integra o JSON. As jogadas, os valores das taxas em caso de empate e os tempos podem variar. Se o prazo terminar durante a cópia, o teste exige que a jogada manual seja recusada antes de aceitar o processamento automático.

**Limites da prova.** Foi uma paragem controlada na mesma máquina, sem escritas durante a cópia. O teste cobre o directório de dados deste PostgreSQL local. Permanecem por demonstrar o restauro do serviço de identidade, sessões, objectos, agendador e transporte de eventos, o restauro para um instante escolhido, uma falha abrupta sob carga e a recuperação noutro equipamento. Os tempos desta amostra não constituem objectivos de serviço. A organização ainda precisa de fixar a perda e indisponibilidade aceitáveis, proteger cópias e chaves e validar uma cópia independente resistente a alterações.
