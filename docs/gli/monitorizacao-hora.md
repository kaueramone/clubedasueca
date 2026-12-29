# Monitorização local da hora

Este controlo apoia a [secção 2.2 da matriz](matriz.md). O [verificador](../../tests/clock-monitor.cjs) lê JSON e emite um relatório na consola. Não executa processos, abre ligações, ajusta relógios ou altera ficheiros. A comparação é relativa ao Windows. **A referência UTC independente e a persistência após reiniciar continuam por demonstrar.**

## Repetir a verificação

Com Node 24, na raiz do projecto, o primeiro comando executa os testes sintéticos. O segundo confere os quatro ficheiros de evidência guardados no projecto. Ambos funcionam sem iniciar WSL ou Supabase.

```powershell
node tests/clock-monitor-tests.cjs
node tests/clock-monitor.cjs
```

Para obter uma leitura actual quando o ambiente local estiver disponível, o [produtor existente](../../tests/wsl-clock.cjs) necessita do Windows, Ubuntu 24.04 em WSL e do dispositivo PTP do Hyper-V. Este comando pode iniciar o convidado e usa apenas o modo de leitura. O segundo processo recebe o JSON pelo canal de entrada.

```powershell
node tests/wsl-clock.cjs | node tests/clock-monitor.cjs --stdin
$LASTEXITCODE
```

A opção `--stdin` aceita uma leitura ou uma lista cronológica de leituras. Avalia o conjunto quando termina a entrada. Para testar uma interrupção, os testes passam uma posição vazia `null` entre leituras válidas. A saída é `0` para verificações locais sem alerta, `1` para uma opção desconhecida e `2` para incidente ou prova ausente. Um resultado do arquivo descreve as amostras guardadas, sem indicar o estado actual do sistema.

## Nova prova simultânea

O comando `npm run local:observed-hour` inicia o [gerador num processo separado](../../tests/local-observed-hour.cjs) e recolhe a hora do WSL pelo PTP do Hyper-V durante a preparação, a hora activa e o fecho. Não altera os relógios. Na [nova execução](evidencias/entregas/hora.json), as 248 observações PTP tiveram um desvio absoluto máximo das medianas de 0,207 ms. As 240 observações de PostgreSQL tiveram um desvio máximo de 2 ms, ida e volta máxima de 1 ms e estimativa máxima com margem de 3 ms. A diferença entre o tempo civil e o monotónico foi de −0,27 ms. Não houve alarmes locais.

`npm run gli:deliveries` volta a conferir os tempos, a cadência, a conversão UTC/Maputo e o início e fim da cobertura desta série, sem contactar o WSL. O ensaio de [reinício da aplicação](evidencias/entregas/reinicio.json) manteve o WSL em funcionamento. Continua por demonstrar o comportamento ao reiniciar a máquina e a entrega de alarmes a operações.

## Evidência histórica verificada

| Origem | Resultado |
|---|---|
| [Ajuste estabilizado](evidencias/relogio-ajustado.json), [leitura intermédia](evidencias/relogio-final.json) e [fecho](evidencias/relogio-fecho.json) | Três medições pontuais, cada uma com duas séries de 11 pares. Desvio absoluto máximo das medianas de 0,003 ms e dispersão máxima de 0,006 ms. |
| [Primeira hora de carga](evidencias/movel-hour.json) | 240 observações a cada 15 s. O maior desvio absoluto entre o PostgreSQL e o Windows foi 2 ms. A maior ida e volta foi 2 ms. A diferença entre o tempo decorrido pelo relógio civil e o monotónico foi 0,19 ms. |

O verificador calcula em cada observação o desvio absoluto acrescido de metade da ida e volta e de 1 ms para arredondamento. O máximo desta estimativa foi **3 ms**. O campo `s` começa na fase activa da carga. A preparação começou mais cedo e não permite atribuir horas UTC individuais a partir de `s`. A segunda hora que [falhou na contagem de avisos de mesa](evidencias/movel-final-falha.json) não contém a série completa e fica fora deste cálculo.

## Perda da sonda na revisão de continuidade

A [prova do supervisor](evidencias/continuidade/supervisor.json) parou o processo de leitura, detectou a ausência em 30 001 ms, confirmou a escrita do diário temporário e verificou o estado de alarme noutro processo. Duas medições saudáveis permitiram a retoma. A execução `npm run local:supervisor` não altera a hora. O diário é local e temporário. A comprovação da entrega ao responsável de operações continua pendente.

## Alarmes e retoma

Os limiares seguintes são critérios internos deste ensaio. A operação e o laboratório terão de acordar os limites aplicáveis ao ambiente candidato.

- A leitura PTP exige 11 pares por série, dispersão até 25 ms e desvio absoluto até 1 s. A referência esperada é `Hyper-V PTP`, com `hyperv_clocksource_tsc_page` e o estado de `systemd-timesyncd` observado no [perfil de teste](homologacao-movel.md#relógios-e-controlo-de-versão). Uma mudança de fonte, ajuste durante a recolha ou sincronização concorrente gera alerta. Este perfil é específico da máquina de ensaio.
- No fluxo fornecido, o monitor alerta se a última leitura tiver mais de 30 s, se uma pausa ultrapassar 30 s, se uma leitura estiver mais de 1 s no futuro, ou se houver repetição ou recuo do relógio. Compara ainda a hora da observação com a última leitura PTP. Admite até 10 ms de antecipação ou 1 s de atraso.
- Na hora de carga, a falta de observações, posições repetidas, atrasos superiores a 7,5 s face à cadência prevista ou desvios superiores a 1 s geram alerta. Uma estimativa que exceda 1 s apenas com a margem de latência fica marcada como incerteza.
- A conversão usa `Africa/Maputo` e conserva até seis casas decimais. Os testes verificam a passagem à meia-noite, a viragem do ano, o dia bissexto e a rejeição de datas inválidas ou sem indicação UTC.
- Uma falha abre um incidente. A primeira amostra limpa inicia a recuperação. A segunda consecutiva repõe o estado local, mantendo a saída `2` para que o incidente continue visível. O estado existe apenas dentro da mesma série.

Se houver alerta, conservar o relatório, identificar os registos afectados e comparar a fonte com uma referência independente antes de aceitar a cronologia. Repetir após a retoma e reconciliar os prazos, movimentos e recibos do intervalo. Este comando isolado não acompanha a ausência de novas execuções. Falta integrar um supervisor com prazo de resposta, entrega de alarmes a operações, retenção verificável e provas de falha e reinício em todos os serviços candidatos.
