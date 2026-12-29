# Créditos de demonstração por período UTC

O [relatório guardado](evidencias/continuidade/periodo.json) cobre as secções 2.5 e 2.6 da [matriz GLI](matriz.md). A prova usou PostgreSQL 17.12 nativo temporário, quatro contas sintéticas e as funções da aplicação para atribuição de créditos, cancelamento e 40 jogadas. Todos os valores são créditos fictícios. O esquema foi reconstruído pelo [instalador de testes](../../tests/database-schema.cjs).

## Resultados

O período completo foi de **2026-12-29 22:09:23,774113 UTC** até **22:09:24,166614 UTC**, com início incluído e fim excluído. O corte intermédio coincidiu com o lançamento da liquidação.

| Período | Lançamentos | Abertura | Adições | Entradas nas mesas | Devoluções | Prémios | Fecho | Pote no fim | Taxas de mesa |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Antes da liquidação | 9 | 400,00 | 50,23 | −54,30 | 14,26 | 0,00 | 410,19 | 40,04 | 0,00 |
| A partir da liquidação | 2 | 410,19 | 0,00 | 0,00 | 0,00 | 32,04 | 442,23 | 0,00 | 8,00 |
| Período completo | 11 | 400,00 | 50,23 | −54,30 | 14,26 | 32,04 | 442,23 | 0,00 | 8,00 |

O saldo final de 442,23 mais a taxa única de 8,00 corresponde aos 450,23 disponíveis. A taxa integra o pote e não volta a ser debitada das carteiras. O cancelamento da mesa em espera devolveu duas entradas de 7,13.

## Como o controlo detecta divergências

- O [leitor](../../tests/gli-period-report.cjs) usa uma única transacção `REPEATABLE READ READ ONLY`. Para cada carteira, soma os movimentos anteriores ao início e acrescenta os do período. Depois retira do saldo observado os movimentos registados a partir do fim. Compara os dois fechos por carteira e soma os desvios absolutos. O cálculo usa valores decimais exactos e centésimos inteiros.
- O controlo de mesas compara o saldo de cada pote com as entradas ainda pendentes nos lugares activos. Confere o montante recebido, a taxa e o saldo de cada recibo. O campo `receipts` conta os recibos da liquidação naquele intervalo e `receiptIssuances` conta os emitidos nele. No primeiro microssegundo da liquidação havia quatro recibos associados e nenhum já emitido.
- A leitura manteve 16 lançamentos enquanto outra sessão confirmou um novo crédito. A leitura seguinte encontrou 17 e confirmou o mesmo fecho histórico. Uma adição de 80,09 no limite superior ficou integralmente no intervalo seguinte. Os períodos adjacentes recompuseram todos os totais. Um intervalo sem movimentos preservou o saldo e sete pares de limites inválidos ou ainda abertos foram recusados.
- As provas negativas alteraram apenas a base descartável. Duas carteiras com desvios opostos de 0,01 produziram diferença líquida zero e diferença absoluta de 0,02. Uma taxa adicional de 0,01 provocou divergência numa mesa e nos quatro recibos. Após reverter cada alteração, a leitura final voltou a coincidir com a original.

## Reprodução

Usar Node 24, as dependências do projecto e binários locais de PostgreSQL com as extensões requeridas pelo instalador. O [auxiliar](../../tests/isolated-postgres.cjs) inicia o servidor em `127.0.0.1` com porta livre e palavra-passe efémera. Os binários podem estar no PATH, em `PG_BIN` ou no pacote portátil já disponível pelo `NODE_PATH`.

```powershell
node tests/gli-period.cjs
node tests/gli-period.cjs 2026-01-01T00:00:00Z 2026-01-02T00:00:00Z
node tests/gli-period.cjs --evidence
```

Cada execução cria uma base nova. As datas de lançamento e o resultado do jogo podem variar. Os dois parâmetros UTC admitem até seis casas decimais e consultam exclusivamente os dados gerados nessa execução. Um intervalo anterior à criação das contas devolve movimentos e saldos nulos em valor. A opção `--evidence` substitui a amostra local pelo resultado das verificações completas.

## Limites

O JSON contém totais e limites temporais, sem identificadores, contactos, descrições de movimentos ou credenciais. A prova pressupõe carteiras inicialmente a zero e todo o histórico disponível. Os carimbos de lançamento podem anteceder a confirmação de transacções concorrentes. Antes de fechar um período operacional é necessário definir o tratamento de lançamentos tardios e validar o corte contra uma fonte independente. Continuam pendentes a aprovação dos campos e prazos de conservação, o controlo de acesso à exportação, a protecção contra reidentificação em grupos pequenos e o arquivo resistente a alterações.
