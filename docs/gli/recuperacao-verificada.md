# Restauro para um ponto escolhido com identidade e pausa

O [ensaio local de recuperação](../../tests/gli-restore-point.cjs) passou com a migração `20261230101506_isolate_authenticated_routines` e os três ficheiros de identidade de teste. Complementa o [restauro de uma mesa após paragem controlada](recuperacao.md). A nova prova distingue o estado da cópia inicial, o ponto de recuperação escolhido e o último estado da origem. Usou um único computador, PostgreSQL 17.12 nativo e quatro contas fictícias.

## Como confirmar o ponto recuperado

A designação local da migração é a da geração inicial. O Supabase atribuiu a versão [20261230102254_isolate_authenticated_routines](../../supabase/migrations/20261230102254_isolate_authenticated_routines.sql) ao mesmo SQL. O relatório abaixo conserva o nome da execução original.

| Momento | Créditos de teste nas carteiras | Comportamento esperado e observado |
|---|---:|---|
| Cópia inicial com a base em funcionamento | 400,00 | As quatro contas já tinham declarado a participação. Duas tinham metadados documentais fictícios. |
| Marcador de recuperação | 450,00 | O titular recebeu 50,00 e activou uma pausa de sete dias. Ambas as operações ocorreram depois da cópia inicial. |
| Origem antes de parar | 500,00 | Uma segunda conta recebeu mais 50,00 depois do marcador. A operação consta do arquivo de transações. |
| Destino restaurado | 450,00 | A reprodução dos registos de transações parou exactamente na posição do marcador. A primeira entrada e a pausa estavam presentes. A segunda entrada estava ausente. |
| Destino após a nova operação | 525,00 | A segunda conta recebeu 75,00. A base registou dois créditos e dois eventos de auditoria no total. Todas as carteiras conferiram com os respectivos movimentos. |

A operação posterior ao marcador ficou deliberadamente fora do restauro. Numa recuperação real é preciso identificar e reconciliar os movimentos, pausas, decisões de acesso e outros eventos posteriores antes de reabrir o serviço. Repetir operações sem conferir a origem pode duplicar créditos ou desfazer restrições válidas.

## Prova de restauro e acesso

1. O teste iniciou uma cópia física com `pg_backup_start` e encerrou-a com `pg_backup_stop` na mesma sessão. Guardou a cópia e dois segmentos completos do registo de transações (WAL) em memória. Depois de encerrar a origem, escreveu os ficheiros num directório temporário distinto. Comparou 1 222 ficheiros por SHA-256 antes de configurar o destino.
2. O destino reproduziu o WAL até ao marcador gravado com `pg_create_restore_point`. O teste exigiu a promoção para escrita e verificou a posição final com `pg_last_wal_replay_lsn()`. A contagem e o resumo ordenado das linhas coincidiram nas 49 tabelas dos esquemas da aplicação, autenticação e armazenamento locais.
3. Os [27 controlos do catálogo](preflight.sql) passaram antes e depois do restauro. Nenhuma função com direitos do proprietário no esquema `public` podia ser executada por `anon` ou `authenticated`. A conta em pausa continuou impedida de criar mesa ou acrescentar créditos. A conta sem documento também não pôde acrescentar créditos.
4. O titular viu um registo de identidade e um terceiro não viu nenhum. O administrador só pôde consultar os dois registos e a pausa com uma sessão simulada de nível AAL2. As quatro referências a objectos permaneceram privadas. O teste não usou fotografias nem contactou serviços de autenticação ou leitura de documentos.

A cópia inicial demorou 1,935 s. Desde o pedido de paragem até à disponibilidade para escrita decorreram **8,601 s**. A comparação e os controlos terminaram aos **8,890 s**. A nova operação autorizada e a conciliação terminaram aos **8,903 s**. Os tempos excluem a instalação inicial do cluster e variam com a máquina.

## Repetir

Usar Node 24, as dependências do projecto e binários nativos do PostgreSQL 17 com as extensões da [homologação local](homologacao-local.md). Configurar `PG_BIN` com o directório dos binários se necessário.

```powershell
node tests/gli-restore-point.cjs
```

O comando cria um cluster isolado apenas em `127.0.0.1`, usa uma credencial efémera e remove a origem e o destino no fim. Não aceita argumentos nem endereços de base de dados. Imprime apenas resultados agregados. O SHA-256 do programa usa o texto UTF-8 com linhas LF.

## Evidência da execução

```json
{
  "status": "PASS",
  "started": "2026-12-30T10:19:02.794Z",
  "finished": "2026-12-30T10:19:14.087Z",
  "target": "local-native-postgresql",
  "synthetic": true,
  "postgres": 170012,
  "method": "physical base backup and WAL replay to named restore point",
  "verifiedFiles": 1222,
  "walSegments": 2,
  "restoredTables": 49,
  "timesMs": {
    "backup": 1935,
    "stopToReady": 8601,
    "stopToChecks": 8890,
    "stopToWrite": 8903
  },
  "controls": 27,
  "adminMfaSimulated": true,
  "pausedEntryDenied": true,
  "missingDocumentDenied": true,
  "beforeStopCredits": "500.00",
  "atRestorePoint": {
    "documents": 2,
    "metadata": 4,
    "exposed": false,
    "paused": 1,
    "pauses": 1,
    "deposits": 1,
    "mismatches": 0,
    "exposedDefiners": 0,
    "credits": "450.00"
  },
  "afterNewCredit": {
    "credits": "525.00",
    "deposits": 2,
    "posted": 2,
    "mismatches": 0
  },
  "lastMigration": "20261230101506_isolate_authenticated_routines",
  "scriptSha256": "195b1d8ae4763d2ad1d1f6b62a278e68ee1382de383cf63fd25e24f1ac9b60d0"
}
```

## Limites e próximos passos

A prova demonstra a recuperação até um ponto nomeado num PostgreSQL local com pouca actividade. A origem foi encerrada de forma controlada. A cópia e o arquivo ficaram em memória na mesma máquina. Não foi ensaiada uma falha física, uma cópia externa imutável, a perda do servidor, o arquivo contínuo, a recuperação do Supabase alojado, a restauração dos objectos binários, o serviço real de MFA, o agendador ou o transporte de eventos.

A [matriz de operação e segurança](matriz.md) continua parcial. Operações precisa de acordar a perda de dados e a indisponibilidade aceitáveis, proteger cópias e chaves e confirmar a retoma numa infraestrutura independente com revisão dos movimentos e dos acessos. Os tempos desta amostra não fixam objectivos de serviço.
