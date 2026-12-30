# Ensaio local de apoio com segundo factor

O [ensaio de navegador](../../tests/gli-assisted.cjs) automatiza parte das secções 1 e 5 do [roteiro assistido](ensaio-assistido.md). Cinco adultos fictícios usam o Supabase local. Quatro jogam e o quinto tem o papel de administrador. Três contextos Chromium isolados representam o participante que pede apoio, outro participante na mesma mesa e o administrador.

## Preparação

Utilizar o ambiente descartável descrito na [homologação local](homologacao-local.md) e confirmar que as portas 56741 e 56742 estão livres no Windows e no WSL. O arranque pode obter o CLI e imagens públicas se não estiverem disponíveis na máquina. O ensaio usa uma compilação temporária do Next.js com fontes do sistema e uma porta livre de loopback. A chave anónima descartável é entregue em memória e a chave de serviço fica no servidor e no processo de preparação. Não carregar ficheiros de ambiente da aplicação.

1. Executar `npm run local:start-mfa` e definir `SUECA_LOCAL_DIR` com o caminho temporário indicado no arranque.
2. Executar `node tests/local-supabase.cjs prepare` uma única vez. Não executar o provisionamento de 140 contas. O ensaio aceita a base vazia ou apenas execuções anteriores deste mesmo cenário que não deixaram mesas abertas.
3. Definir `SUECA_PLAYWRIGHT` com o caminho de `playwright-core` e `SUECA_CHROMIUM` com o executável local, caso se use uma instalação fora do projecto. Executar `node tests/gli-assisted.cjs`. Por omissão, a associação do autenticador ocorre no navegador. Com `SUECA_ASSISTED_ENROLLED=1`, a preparação associa o factor, termina a sessão e volta a autenticar a conta com palavra-passe. O navegador tem de pedir o código do autenticador já associado. Manter os relógios alinhados e não mudar a hora durante a sessão.
4. Conservar a saída JSON num ficheiro novo, sem substituir provas anteriores. Depois dos ensaios, executar `npm run local:stop` com o mesmo `SUECA_LOCAL_DIR`. Este passo elimina os dados da instância descartável.

## O que se observa

- As contas são criadas pelo GoTrue local e entram com palavra-passe. As sessões do navegador usam cookies SSR emitidos localmente. O ensaio não passa pelo formulário externo de login nem altera as regras do Turnstile.
- A [partida de preparação](../../tests/local-deadline.cjs) usa RPC, 10 créditos por lugar, uma expiração real de 30 segundos, 39 jogadas manuais e quatro recibos. Este passo fornece uma mesa concluída para a denúncia.
- O titular regista o pedido no navegador. Outro participante é encaminhado para o painel ao tentar abrir a administração. A sua lista não inclui o pedido. O administrador ainda em AAL1 é encaminhado para Segurança administrativa. Em ambos os casos, leituras autenticadas do pedido e das mensagens não devolvem linhas.
- A interface verifica o código TOTP do autenticador local. Na sessão elevada a AAL2, o administrador compara as métricas do painel com os totais da base local, pesquisa por referência inexistente, pelo pedido e pela mesa e confirma o vínculo do participante.
- O encerramento sem resposta é recusado. O administrador responde e encerra, o titular reabre o mesmo pedido e o administrador volta a responder e a encerrar. A página recarregada apresenta as quatro mensagens. O outro participante continua sem acesso. Não podem ficar mesas abertas, divergências de saldo ou variações nos totais durante o atendimento.

O relatório conserva horários UTC, identificação da compilação temporária, contagens e resultados. Identificadores de contas, mensagens, credenciais, segredos TOTP, cookies e fotografias do ecrã ficam excluídos. O registo de falha identifica a fase. Esta execução não abrange os cinco navegadores em simultâneo, a avaliação humana da denúncia ou uma decisão de certificação.

## Resultados de 30 de dezembro de 2026

O primeiro ensaio decorreu entre 10h16m26 e 10h18m01 UTC no Chromium 147.0.7727.15 com Next.js 16.5.3. Passou a associação do autenticador no navegador. O pedido teve quatro mensagens humanas, duas resoluções e uma reabertura. As carteiras somaram 492 créditos fictícios e as taxas somaram 8. Não houve divergências de saldo, mesas abertas, pedidos externos ou erros de página. O SHA-256 do inventário da compilação temporária foi `2338a7db94d4e0478009e258750147f1b7eff50ca3f1517cda1f8b62630fc98a`.

A [migração de isolamento das rotinas autenticadas](../../supabase/migrations/20261230102254_isolate_authenticated_routines.sql) foi aplicada à mesma instância local entre as duas execuções. O segundo ensaio decorreu entre 10h18m48 e 10h20m16 UTC, com cinco contas novas e `SUECA_ASSISTED_ENROLLED=1`. O administrador iniciou uma sessão nova, viu o acesso recusado em AAL1, introduziu o código do autenticador já associado e abriu o painel em AAL2. A denúncia foi registada, reaberta e resolvida sem perder o histórico. Entre as rotinas abrangidas pela migração exercitaram-se a confirmação da elegibilidade, a criação e entrada na mesa, a consulta do estado, a verificação de administrador, o envio de mensagens de apoio e a alteração de estado.

Uma leitura agregada após a segunda execução confirmou dois factores verificados, dois pedidos resolvidos, oito mensagens humanas, seis mensagens automáticas e oito recibos. Os totais acumulados de 984 nas carteiras e 16 em taxas conferem com os 1 000 créditos de teste emitidos. Nenhuma função `SECURITY DEFINER` do esquema `public` tinha permissão de execução para os papéis `anon` ou `authenticated` nessa instância. As compilações e os fluxos de associação diferiram entre as execuções. As durações não servem para medir o impacto isolado da migração.

### Registo da execução após a migração

```json
{
  "passed": true,
  "target": "local-supabase",
  "measuredAt": "2026-12-30T10:20:16.958Z",
  "browser": "Chromium 147.0.7727.15",
  "next": "16.5.3",
  "build": {
    "files": 289,
    "bytes": 6113319,
    "sha256": "917ed46dec93501e5c5ff9a5490438b164bd706d8ec86f8075b8a0da2ea82625",
    "scope": "temporary Next BUILD_ID, server, static"
  },
  "stages": [
    {
      "name": "temporary-next-build",
      "startedAt": "2026-12-30T10:18:48.599Z"
    },
    {
      "name": "five-synthetic-accounts",
      "startedAt": "2026-12-30T10:19:19.396Z"
    },
    {
      "name": "prepare-existing-factor-and-new-session",
      "startedAt": "2026-12-30T10:19:20.706Z"
    },
    {
      "name": "four-player-rpc-game",
      "startedAt": "2026-12-30T10:19:21.129Z"
    },
    {
      "name": "three-isolated-browsers",
      "startedAt": "2026-12-30T10:19:52.152Z"
    },
    {
      "name": "report-via-ui",
      "startedAt": "2026-12-30T10:19:53.120Z"
    },
    {
      "name": "peer-denied",
      "startedAt": "2026-12-30T10:19:55.101Z"
    },
    {
      "name": "admin-aal1-denied",
      "startedAt": "2026-12-30T10:19:56.566Z"
    },
    {
      "name": "admin-existing-factor-challenge",
      "startedAt": "2026-12-30T10:19:57.184Z"
    },
    {
      "name": "admin-overview",
      "startedAt": "2026-12-30T10:20:01.220Z"
    },
    {
      "name": "desk-lookup-ticket-and-table",
      "startedAt": "2026-12-30T10:20:01.470Z"
    },
    {
      "name": "premature-resolution-denied",
      "startedAt": "2026-12-30T10:20:03.412Z"
    },
    {
      "name": "first-reply-and-resolution",
      "startedAt": "2026-12-30T10:20:03.891Z"
    },
    {
      "name": "same-ticket-reopened",
      "startedAt": "2026-12-30T10:20:05.287Z"
    },
    {
      "name": "second-reply-and-reload",
      "startedAt": "2026-12-30T10:20:15.187Z"
    },
    {
      "name": "ledger-and-message-counts",
      "startedAt": "2026-12-30T10:20:16.955Z"
    }
  ],
  "syntheticAccounts": 5,
  "browserContexts": 3,
  "gameTransport": "PostgREST",
  "manual": 39,
  "automatic": 1,
  "receipts": 4,
  "previouslyEnrolled": true,
  "adminAal1Denied": true,
  "adminTotpVerified": true,
  "adminAal2Allowed": true,
  "peerHidden": true,
  "searchByTicketAndGame": true,
  "prematureResolutionDenied": true,
  "resolvedTwice": true,
  "reopenedSameTicket": true,
  "historyAfterReload": true,
  "metrics": {
    "external": 0,
    "pageErrors": 0,
    "dialogs": 0
  },
  "counts": {
    "tickets": 1,
    "messages": 4,
    "open": 0,
    "mismatches": 0,
    "wallets": 984,
    "fees": 16
  }
}
```
