# Último lugar, prazo de proposta e retoma do pagamento

Em 29 de dezembro de 2026 às 22h09 UTC, a [prova local](evidencias/continuidade/lugares.json) passou num PostgreSQL 17.12 descartável com 217 contas sintéticas e até nove ligações SQL. As operações dos jogadores usaram o papel `authenticated` e as RPCs do produto. Os testes duraram 64,37 s, excluindo o arranque e o encerramento do servidor.

Esta prova de engenharia apoia a revisão interna das secções 6.13.4 e 6.13.5 da GLI-19. A interpretação e a aceitação dos requisitos cabem ao laboratório e à entidade competente.

## Selecção e entrada

- **Elegibilidade.** Sem declaração, com país diferente de MZ ou sem aceitação dos termos, os pedidos correspondentes foram recusados. Uma pausa iniciada após a proposta bloqueou a aceitação e permitiu recusá-la. O saldo foi revisto antes da entrada. O anfitrião e quem já estava na mesa não a receberam como sugestão. O único lugar financeiramente acessível foi encontrado para além da primeira página, mesmo com 37 outras mesas mais caras.
- **Identidade do pedido.** Seis transacções da mesma conta pediram uma proposta em simultâneo e receberam o mesmo identificador. Outra conta não conseguiu aceitar essa proposta nem um convite alheio. Uma recusa repetida continuou válida após nova tentativa de aceitação. Entrar manualmente antes de responder à proposta conservou a origem manual.
- **Último lugar.** A mesa já tinha o anfitrião, uma entrada manual e uma por convite. Quatro pessoas aceitaram a proposta para a vaga restante, cada uma com dois pedidos. O teste reteve a mesa e confirmou com `pg_blocking_pids` que oito sessões distintas estavam bloqueadas antes de as libertar. Uma pessoa conseguiu o lugar e as outras três receberam `unavailable`. As duas respostas de cada pessoa coincidiram. Houve quatro débitos de dez créditos, quatro lugares com registo de equipa e posição, e quarenta cartas distintas nas quatro mãos.

## Prazo sem resposta

A [migração](../../supabase/migrations/20261229220500_offer_expiry.sql) mantém os parâmetros de `public.random_table` e de `public.process_expired_turns`. A aceitação verifica o prazo de 60 s após obter os bloqueios de perfil, proposta, mesa e carteira. A primeira página de cada execução do agendador com `service_role` fecha até 200 propostas vencidas sem resposta e devolve a contagem em `expired_offers`. Os registos ocupados aguardam outra passagem. O prazo de aceitação independe dessa limpeza.

O [ensaio de prazos](../../tests/gli-seats-deadline.cjs) deixou decorrer o tempo real. De 204 propostas, 202 não tiveram resposta. A primeira passagem após o prazo fechou 200. Outras duas chamadas em paralelo fecharam uma no total. A última foi recuperada após libertar o perfil ocupado. Repetir a chamada não criou decisões adicionais.

As duas pessoas restantes tentaram aceitar antes do prazo. Uma ficou bloqueada pela carteira e a outra pela mesa já bloqueada pela primeira. Os dois bloqueios estavam confirmados 4,956 s antes do primeiro vencimento. Ambas as respostas foram `expired`. Não houve novos lugares ou débitos. A base registou as 204 decisões entre 60,363 e 61,048 s após a emissão. Este intervalo mede quando o ensaio executou a limpeza e libertou as esperas.

## Falha durante a liquidação

Numa segunda partida, um [gatilho exclusivo do teste](../../tests/gli-seats-settlement.cjs) interrompeu a transacção após o primeiro crédito, já com a 40.ª carta e a mudança de estado para `finished` visíveis dentro da transacção. O teste verificou o movimento e o saldo antes de provocar a excepção. Após a reversão, os dados das doze tabelas comparadas coincidiam com os anteriores à jogada. A mão, a vez e o prazo foram preservados.

Após remover o gatilho, dois pedidos concorrentes repetiram a carta com o instante original do turno. Um foi aceite. O outro e uma tentativa posterior foram recusados. A partida terminou com 40 cartas distintas, 120 pontos, uma liquidação, quatro recibos conciliados, dois prémios de 16 créditos e oito créditos de comissão. O teste também aceita o resultado de empate previsto no produto, com quatro devoluções e comissão zero.

## Auditoria e limites

Nas duas partidas e nos cenários de espera, as 213 propostas corresponderam a 213 decisões. Houve uma aceitação, três recusas, cinco indisponibilidades e 204 expirações. A verificação cruzou conta, mesa, proposta, valor, prazos e decisão. Não ficaram mesas abertas nem diferenças nas carteiras. O total entre saldos e comissão foi de 21 700 créditos fictícios.

Para repetir, executar `node tests/gli-seats.cjs` com os binários PostgreSQL 17 disponíveis em `PG_BIN`, no `PATH` ou através do pacote portátil suportado pelo [instalador de teste](../../tests/isolated-postgres.cjs). O [programa](../../tests/gli-seats.cjs) imprime apenas resultados agregados e descarta a base. A ordem dos vencedores e a duração variam.

O teste verifica critérios de acesso e a presença de uma mesa elegível fora da página visível. Não mede a uniformidade estatística entre várias mesas elegíveis, a justiça da ordem de aquisição dos bloqueios ou o tempo de espera em produção. A autenticação foi simulada no PostgreSQL. As chamadas do agendador foram explícitas. A excepção SQL não simula perda física do servidor, recuperação de cópias de segurança ou indisponibilidade de um prestador de pagamentos. O ensaio não inclui utilizadores reais, Supabase alojado, navegador ou rede móvel.
