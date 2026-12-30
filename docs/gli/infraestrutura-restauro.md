# Restauro local de PostgreSQL, Auth e Storage

Este ensaio usa duas instâncias descartáveis do Supabase CLI. A origem fica parada durante todas as verificações do destino. Os dados são sintéticos e os créditos de teste não têm valor monetário. Não há transferência para fora da máquina.

## O que se recupera

O [ensaio Node](../../tests/gli-infra.cjs) cria três contas no GoTrue local e confirma a elegibilidade de cada uma. A primeira conta guarda 65 536 bytes aleatórios num bucket privado criado para este ensaio. As políticas desse bucket autorizam o envio para a pasta do próprio utilizador e a leitura pelo proprietário. Dois outros utilizadores autenticados têm de receber uma recusa. Nenhuma regra dos buckets da aplicação é alterada.

Uma entrada de 10 créditos numa mesa em espera e uma mensagem privada são gravadas antes da cópia. As três contas terminam a sessão. Os clientes fecham as ligações antes de parar os serviços da origem.

O [procedimento Docker](../../tests/gli-infra.sh) confirma a identidade da instância descartável, verifica portas e volumes e recusa um destino existente. O PostgreSQL encerra pelo `pg_ctl`. O estado `shut down` é conferido com `pg_controldata`. Os volumes de PostgreSQL e Storage são montados em modo de leitura e copiados para dois arquivos locais com atributos estendidos. Os arquivos ficam no directório temporário privado do ensaio. Verificam-se os resumos SHA-256 e a diferença entre o arquivo de Storage e um fluxo truncado. Depois da extracção, o GNU tar compara cada volume de destino com o respectivo arquivo, antes de o servidor arrancar.

O destino usa outro projecto, rede, volumes, contentores e portas. Não se aplicam migrações nem se recriam utilizadores no destino. Confere-se a identidade do conjunto PostgreSQL, o número de registos, a presença da mesa em espera e os 27 controlos do [diagnóstico de catálogo](preflight.sql). Os três logins usam outra vez palavra-passe. A cópia tem de devolver exactamente o conteúdo ao proprietário e negar a leitura aos restantes utilizadores.

Os três clientes autenticados subscrevem os mesmos filtros Realtime de mensagens e de saldos. Cada cliente subscreve também o seu próprio sinal de presença. A verificação aguarda pelo canal de replicação lógico `wal2json`, pelas nove subscrições e por um evento efectivo de presença em cada cliente. Apenas os sinais de presença podem ser repetidos. A anulação da mesa pela RPC normal tem de repor os 10 créditos uma única vez. Uma nova mensagem privada tem de chegar ao remetente e ao destinatário e ficar oculta para o terceiro. A comparação final confere cada carteira com os movimentos e exige zero mesas abertas.

## Como reproduzir

1. Utilizar Linux ou WSL Ubuntu 24.04 com Docker local e os pré-requisitos da [homologação](homologacao-local.md). Reservar as portas 56741 e 56742 para a origem e 56841 e 56842 para o destino, apenas em `127.0.0.1`. É necessária a imagem local `postgres:16` como fornecedor do GNU tar. Esse contentor auxiliar corre sem rede e não executa PostgreSQL.
2. Executar `npm run local:start-mfa` e definir `SUECA_LOCAL_DIR` com o caminho indicado. O CLI Linux x86-64 usado é o 2.81.3. O arranque pode obter o CLI e imagens públicas quando faltam na máquina. A cópia física requer imagens compatíveis e o mesmo formato dos volumes.
3. Executar `node tests/local-supabase.cjs prepare` uma vez, sem provisionar outras contas. Executar `node tests/gli-infra.cjs`. Manter o JSON emitido numa pasta nova. Não publicar os arquivos de dados, chaves, registos internos de arranque ou sessões.
4. Para conferir também a interface, definir `SUECA_PLAYWRIGHT` e `SUECA_CHROMIUM` como no [ensaio assistido automatizado](ensaio-automatizado.md) e executar `node tests/gli-infra-dashboard.cjs` antes da limpeza. A origem deve continuar desligada. O [teste do painel](../../tests/gli-infra-dashboard.cjs) reserva temporariamente a porta livre 56741 utilizada pelo construtor local do Next.js e reencaminha apenas para o destino em 56841. O GoTrue local gera e consome um código de utilização única em memória, sem envio de email. Esta verificação é independente dos três logins por palavra-passe.
5. No fim, executar `node tests/gli-infra.cjs clean` para eliminar o destino e os arquivos. Só depois executar `npm run local:stop` para eliminar a origem. Se o ensaio parar antes de criar o destino, verificar a etapa devolvida e a presença dos recursos locais antes da limpeza. Nunca utilizar `--all`.

Uma cópia a frio introduz indisponibilidade planeada. O ensaio não mede perda de dados com escritas concorrentes, recuperação pontual, falha de uma região, eficácia de cópias do fornecedor ou preservação de sessões activas. Não testa credenciais reais nem aprova prazos de recuperação.

## Resultados de 30 de dezembro de 2026

O [registo local](evidencias/infra-local.json) começou às 10h49m43 UTC. O tempo decorrido inclui preparação dos volumes, paragem da origem, cópia, extracção, arranque e controlos. A comparação final dos arquivos e o encerramento das sessões ficaram fora do tempo funcional.

| Marco | Segundos desde o início |
|---|---:|
| Cópia e comparação dos volumes antes do arranque | 51,305 |
| Arranque e validação do destino | 120,126 |
| Três logins por palavra-passe | 120,369 |
| Leitura integral dos 65 536 bytes e duas recusas | 120,445 |
| RPC, entregas e conciliação | 123,657 |

O registo ficou concluído às 10h52m02 UTC. A mensagem nova chegou uma vez ao remetente, uma vez ao destinatário e zero vezes à terceira conta. Só o proprietário recebeu a actualização de saldo. No fim havia cinco movimentos, 300 créditos, zero mesas abertas e zero divergências. A consulta de prontidão da replicação levou 1,520 segundos a partir da subscrição e os três sinais de presença foram confirmados em 1,662 segundos.

Numa execução de diagnóstico anterior, a confirmação das entregas falhou com uma espera fixa de um segundo após subscrever. A operação foi contabilizada e o ensaio falhou. Não há registo suficiente para atribuir uma causa exclusiva. A execução acima usou uma instância nova e exigiu prova de entrega dos sinais de presença antes de iniciar as operações.

### Acesso ao painel recuperado

A [prova independente do painel](evidencias/infra-local-dashboard.json) terminou às 10h55m15 UTC no Chromium 147.0.7727.15, com ecrã de 390 × 844 e compilação temporária do Next.js 16.5.3. A abertura e o recarregamento de `/dashboard` devolveram HTTP 200 na sessão do titular da carteira. A saudação correspondeu à primeira palavra da alcunha, o acesso às mesas estava disponível e o saldo mostrava 100 créditos fictícios após o reembolso. Não houve pedidos externos do navegador, envio de email ou erros de página. Uma consulta local após terminar a sessão confirmou zero sessões, zero mesas abertas e o saldo total de 300 créditos.
