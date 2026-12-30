# Procedimento de pré-submissão

Clube da Sueca · 29 de dezembro de 2026 · versão de trabalho · sem envio ao laboratório

Ver o [registo de decisões e provas ainda necessárias](decisoes.md).

## Decisões a obter por escrito

1. **Operador e jurisdição.** Registar entidade legal, contacto técnico, modalidade, território, versão da norma, finalidade da avaliação e destinatários autorizados. Confirmar com a IGJ o enquadramento da Sueca em dupla com comissão e o laboratório aceite.
2. **Produto.** Separar a avaliação da demonstração, do gerador, do jogo entre pares e de uma eventual operação monetária. Definir o tratamento do treino, bot de comunidade, convites, chat, afiliação, conta de teste, plataforma e componentes de terceiros.
3. **Regulamento.** Obter decisão sobre tempo esgotado, ausência, suspensão da partida, perda de ligação, liquidação e anulação. Fixar os mesmos valores no cliente, no servidor e no texto aprovado.
4. **Prova técnica.** Acordar quantidade de amostras, formato, necessidade de saída bruta e da selecção aleatória de mesa, componentes sujeitos a revisão, critérios de segurança, equivalência da infraestrutura e canal seguro de entrega.

A GLI disponibiliza orientações para a revisão de software e do gerador. A ferramenta local abaixo é própria do projecto. A aceitação do formato e o tamanho da amostra ficam ao critério do laboratório. [Especificações da GLI para ensaios do gerador](https://gaminglabs.com/getting-started/technical-specifications-for-rng-testing/)

## Como executar e conferir

Começar pela [revisão por WebSockets](websockets.md) e confirmar o [formato do ensaio](perguntas-laboratorio.md). A lista seguinte pressupõe as dependências já instaladas. Não inclui consultas ao registo de pacotes.

Usar uma cópia dedicada do repositório, com Git, Node 24, npm e PostgreSQL 17 nativo com `pgcrypto` e `uuid-ossp`. Encontrar `initdb`, `postgres` e `pg_ctl` pelo `PATH` ou apontar `PG_BIN` para a pasta dos executáveis. Há também uma [opção portátil para Windows](../multiplayer-capacidade.md). Em Linux executar como utilizador comum. Os ensaios nativos criam e encerram uma base descartável em loopback. Não precisam de acesso ao serviço publicado.

```sh
npm test
npm run test:db
npm run lint
npm run typecheck
npm run test:upgrade
npm run test:continuity
npm run test:capacity
npm run test:offers
npm run test:restore
npm run test:mobile
npm run test:deadlines
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
npm run gli:kit
```

O perfil padrão conserva 140 contas sintéticas por cenário SQL. Para a execução com Auth, PostgREST, WebSockets e Chromium seguir a [nova prova de entregas](entregas-realtime.md). Conferir a coerência das provas da execução guardada com `npm run gli:deliveries` e `npm run gli:continuity`. Seguir também a [revisão de continuidade](continuidade.md) para a segunda fase local. O comando `npm run gli:mobile` confere o arquivo anterior. As consultas `npm audit` e a instalação de dependências podem contactar o registo externo e ficam fora da prova local.

O comando `npm run gli:evidence -- 1000` imprime o caminho de uma nova pasta sob `output/gli`. Para conferir uma nova recolha, usar esse caminho no lugar de `docs/gli/evidencias/websockets/amostra` abaixo. O exemplo verifica a recolha que acompanha este dossiê, no estado exacto dos ficheiros desta revisão.

```sh
npm run gli:verify -- docs/gli/evidencias/websockets/amostra
```

- [baralhos.jsonl](evidencias/websockets/amostra/baralhos.jsonl) contém uma lista de 40 identificadores por linha, em UTF-8 com fim LF. Cada execução produz novos resultados.
- [manifesto.json](evidencias/websockets/amostra/manifesto.json) contém data UTC, plataforma, processador, versões do motor e extensão, SHA-256 da definição obtida do catálogo PostgreSQL, amostra e inventário seleccionado. O identificador Git é a base de trabalho. `modifiedInputs` sinaliza alterações locais. O manifesto não contém os conteúdos dos ficheiros inventariados.
- A [ferramenta](../../scripts/gli-evidence.cjs) recusa cartas repetidas ou inválidas e alterações do inventário durante a geração. A conferência volta a calcular o resumo da amostra e de cada ficheiro local, valida contagem, formato e permutações. Uma pasta sem manifesto está incompleta. A última recolha inclui dois inventários completos, um dos ficheiros ensaiados e outro com terminações LF para o Git. A cópia tem de coincidir byte a byte com um dos dois conjuntos. Preservar os originais.
- O manifesto tem de ser guardado por um responsável independente, assinado e associado à entrega. A conferência local por si só não autentica quem o produziu nem a versão instalada. Os binários, dependências transitivas instaladas, imagens do sistema, configurações e funções do serviço publicado ainda carecem de identificação independente.

Para verificar a compilação, correr `npm run build` com `PLATFORM_MODE=beta`, `NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co` e `NEXT_PUBLIC_SUPABASE_ANON_KEY=local-audit-placeholder`. Esta configuração verifica a compilação. Para ensaios de integração, configurar os serviços exclusivos de homologação e nunca reutilizar os dados de produção.

## Especificação técnica da amostra

O [catálogo local](evidencias/catalogo-final.json) identifica as funções de aplicação instaladas, os privilégios de execução seleccionados e os resumos de estruturas e políticas. Pode ser recolhido novamente com `npm run local:catalog` antes de encerrar a instância. A comparação exige o mesmo conjunto de esquemas, versão e convenções de representação do PostgreSQL. O catálogo não inclui conteúdo de contas, mensagens ou corpos SQL.

A amostra desta fase foi gerada por `npm run local:evidence -- 1000` sobre o Supabase local de homologação em modo de leitura. O comando `npm run gli:evidence -- 1000` continua disponível para repetição em PostgreSQL independente. O componente avaliado localmente é [private.secure_sueca_deck()](../../supabase/migrations/20261010153805_cryptographic_online_shuffle.sql), executado no PostgreSQL 17.6 da [instância local](../../tests/local-supabase.cjs) ou, no ensaio independente, através de [isolated-postgres.cjs](../../tests/isolated-postgres.cjs). O teste de regressão PGlite usa uma adaptação e fica fora da recolha.

1. Formar o baralho com `hearts, diamonds, clubs, spades` e, dentro de cada naipe, `2, 3, 4, 5, 6, Q, J, K, 7, A`. Por exemplo, `hearts-2`.
2. Executar Fisher–Yates com índices de 40 a 2. Para cada índice `i`, obter um octeto de `extensions.gen_random_bytes(1)`. Descartar e repetir se o valor for maior ou igual a `256 - (256 % i)`. Trocar a carta de posição `i` pela de posição `1 + (valor % i)`. As posições começam em 1 no SQL.
3. A saída da ferramenta é a permutação final. Na mesa online a distribuição em ordem de lugar é de quatro blocos sucessivos de dez cartas, sem reposição. O naipe da décima carta determina o trunfo. O turno inicial é o da posição 1, numa mesa de posições 0 a 3.
4. Registar dependências efectivas do servidor escolhido, biblioteca criptográfica, sistema operativo, fontes de entropia, tratamento de falhas e diferença entre o motor local e o alojado. A ferramenta não exporta bytes brutos, estados secretos, cartas de partidas reais ou dados pessoais. A selecção de mesa por UUID e o modo de treino são caminhos distintos.

As 1 000 permutações destinam-se a validar o processo de recolha. O resultado estatístico, a avaliação de imprevisibilidade e a aprovação do método estão pendentes.

## Roteiro de aceitação em homologação

| Caso | Acção com contas fictícias | Prova a guardar |
|---|---|---|
| Acesso | Testar menor, adulto, termos antigos, perfil bloqueado, identidade pendente, pausa e segundo separador. | Decisão do servidor, versão do consentimento, registo horário e ausência de débito indevido. |
| Mesa | Formar a dupla manualmente, recusar oferta, deixá-la expirar, concorrer pela última vaga e repetir aceitação. | Oferta, decisão, lugares, movimentos e saldo inicial e final. |
| Partida | Realizar vitória de cada equipa e empate. Comparar as quatro vistas com os eventos da partida. | Distribuição autorizada, 10 vazas, total de 120 pontos, trunfo, resultado, taxa, recibo e histórico. |
| Prazo | Perder a ligação antes e depois do fim do turno, fechar os quatro navegadores e reabrir. | Hora de corte do servidor, origem de cada acção, uma jogada por vez e atraso até actualização nos clientes. |
| Integridade | Registar suspeita de conluio e seguir o caso no apoio até à resolução. | Identificador da mesa, histórico preservado, revisor, decisão fundamentada e resposta ao jogador. |
| Privilégios | Verificar operador, administrador sem segundo factor e administrador confirmado. Testar alteração de acesso autorizada e revogação. | Permissões efectivas, sessão, autor, alvo e estados anterior e posterior. |
| Continuidade | Ensaiar indisponibilidade, retoma, anulação aprovada e restauro isolado. | Tempos e perdas medidos, reconciliação de registos, notificações, excepções e assinatura do responsável. |

## Pacote para entrega autorizada

- Declaração de âmbito assinada, regulamento versionado, fluxo da partida e manual de operações. Rever a documentação interna anterior da IGJ com as alterações de dezembro.
- Versão fechada com código, instruções de construção, inventário de componentes e fornecedores, esquemas, histórico reconciliado, configurações expurgadas e identificação dos artefactos instalados.
- Relatórios dos casos, provas originais protegidas, matriz de requisitos aprovada, desvios e responsáveis. Juntar a recolha acordada com o laboratório e o registo de custódia com datas, resumos, remetente e destinatário.
- Acesso temporário individual a homologação, permissões mínimas, contas por perfil e canal separado para credenciais. Registar data de revogação. Excluir segredos, cópias de produção, BI, mensagens privadas e directórios de trabalho do pacote comum.

[Decisão de publicação](README.md) · [Matriz de preparação](matriz.md)
