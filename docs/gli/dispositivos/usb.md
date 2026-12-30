# Android por USB para observar a página inicial

**Estado actual · apenas simulação local.** O teste preparatório verificou a configuração da aplicação e simulou o arranque e fecho do servidor em memória. Não houve telefone ligado pelo teste, execução de ADB, abertura de portas, acesso à produção ou observação física. Esta preparação não preenche nenhuma das oito etapas da [ficha de campo](index.html).

## Verificação sem equipamento

Com as dependências já instaladas, na raiz do projecto, execute o [simulador](../../../tests/gli-devices-usb.cjs).

```powershell
node tests/gli-devices-usb.cjs --simular
```

O único modo disponível é a simulação. O programa testa a função `serve` do [auxiliar de navegador](../../../tests/local-browser.cjs) com substitutos em memória para processos, rede e consulta de disponibilidade. Verifica a regra de domínio do projecto, a porta prevista, a configuração de demonstração e a ausência das chaves do agendador e do servidor privilegiado. Uma porta livre é uma condição hipotética do ensaio. A simulação não verifica se está livre neste computador.

A resposta inclui `physicalDeviceTested: false`, `adbInvoked: false` e `fieldObservations: 0`. Há 21 casos de recusa, incluindo portas da API e da base de dados, origem pública, perfis não isolados, dispositivos múltiplos e tentativa de usar o roteiro no iPhone. Não introduzir endereços, números de série ou credenciais.

## Escolha do transporte

A opção a avaliar com um aparelho autorizado é **Port forwarding** do Chrome DevTools por USB. A documentação descreve o tráfego pelo cabo e o código do Chromium associa o receptor de encaminhamento ao endereço IPv4 local do aparelho. A aplicação no computador também fica em `127.0.0.1`. É uma proposta baseada no código consultado e ainda precisa de validação na versão instalada. [Guia do Chrome](https://developer.chrome.com/docs/devtools/remote-debugging/local-server/) · [Implementação do receptor no Chromium](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/tethering_handler.cc#214)

O Android oferece também `adb reverse`. A forma habitual `tcp:PORTA` pode criar um receptor em todas as interfaces no aparelho, conforme a implementação AOSP consultada. O cliente valida a porta como número, pelo que acrescentar o nome do anfitrião ao argumento pode ser recusado. Por esse motivo o roteiro de isolamento exclui esta alternativa. [Encaminhamento oficial no Android](https://developer.android.com/develop/ui/views/layout/webapps/access-local-server) · [Escolha da interface no AOSP](https://android.googlesource.com/platform/packages/modules/adb/+/ac561557/socket_spec.cpp) · [Validação dos argumentos no AOSP](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/adb_utils.cpp)

## Procedimento futuro com autorização

Usar apenas um Android de ensaio sob controlo da equipa, um cabo de dados e um computador de confiança. Preparar perfis de navegador de teste, sem contas pessoais, cookies ou sincronização. Outras aplicações locais do telefone também podem tentar chegar à porta. Deixar desligados Wi-Fi, dados móveis, partilha de Internet, depuração sem fios e quaisquer outros caminhos de rede no aparelho. Não utilizar um servidor ADB configurado para acesso remoto. Confirmar previamente que o Chrome instalado suporta o encaminhamento local. Em caso de dúvida, parar.

1. Na máquina de ensaio, confirmar que a porta local 3379 está disponível e que não há serviços de produção nem outra sessão nesse endereço. O exemplo abaixo é para a futura sessão autorizada. Executá-lo **inicia um processo Next temporário**. A preparação usa fontes de sistema, um valor fictício e uma cópia temporária do projecto. Dispensa Docker, Supabase e uma conta Vercel. Estão previstos cinco minutos após o arranque. Aguardar o encerramento automático.
2. Activar a depuração USB no Android de teste apenas durante a sessão. Ligar o cabo e autorizar exclusivamente o computador de ensaio. Não guardar identificadores ou imagens da lista de aparelhos. [Preparação do Android no Chrome](https://developer.chrome.com/docs/devtools/remote-debugging)
3. No Chrome do computador, abrir `chrome://inspect/#devices`. Em **Port forwarding**, usar um perfil de ensaio sem regras adicionais. Definir a porta do dispositivo como `3379` e o destino como `127.0.0.1:3379`. Não activar entradas predefinidas para outros serviços. Não criar regras de firewall, proxy, acesso pela rede local ou encaminhamento das portas 56741 e 56742.
4. No Chrome do Android, abrir apenas `http://127.0.0.1:3379/`. Confirmar a identificação da demonstração. Observar o aviso de idade, a disposição em retrato e paisagem, o desafio de três vazas, o toque, a repetição do desafio e a leitura das perguntas frequentes. Não iniciar sessão, criar conta, enviar ficheiros ou entrar numa mesa. Se a página for inesperada, fechar imediatamente.
5. Fechar a página, remover só a regra 3379 criada para esta sessão, desligar o encaminhamento no perfil de teste e retirar o cabo. Desactivar a depuração temporária e repor as definições do aparelho. Confirmar que o processo do ensaio terminou. Nunca terminar processos de terceiros para libertar uma porta.

### Exemplo de arranque futuro no PowerShell

O exemplo não integra o simulador. Executar na raiz do projecto apenas na presença do operador e do aparelho autorizados. Se o arranque falhar, não continuar com o encaminhamento.

```powershell
@'
const {prepare,serve,stop,clean}=require('./tests/local-browser.cjs')
async function run(){
  const dir=await prepare({quiet:true})
  let app
  try {
    app=await serve(dir,'local-public-test',{port:3379})
    if(app.origin!=='http://127.0.0.1:3379') throw Error()
    console.log('Página temporária disponível por cinco minutos em '+app.origin+'/')
    await new Promise(resolve=>setTimeout(resolve,300000))
  } finally {
    try { await stop(app?.server) } finally { clean(dir) }
  }
  console.log('Ensaio local encerrado.')
}
run().catch(()=>{console.error('Arranque ou fecho incompleto. Não continuar.');process.exitCode=1})
'@ | node -
```

## Limites para a mesa e o iPhone

A [página inicial](../../../src/app/page.tsx) e o [desafio das três vazas](../../../src/components/club/trick-lesson.tsx) permitem a observação visual proposta. O [cliente da mesa](../../../src/features/game/game-table.tsx) inicializa o cliente Supabase mesmo no treino. O auxiliar de testes injecta a configuração no navegador Playwright e prepara sessões separadas em memória. O Chrome do telefone não recebe estes dados através do cabo. Não copiar chaves ou cookies, não encaminhar a base e não desactivar o controlo de acesso.

Uma ligação USB pode continuar a funcionar quando a rede móvel é desligada. Cortar o cabo também não reproduz uma passagem entre operadoras ou a latência de rádio. Manter as oito observações de campo pendentes até dispor de um ambiente privado acessível ao aparelho com as contas fictícias autorizadas.

No iPhone, o procedimento Android não se aplica. A Apple documenta a inspecção do Safari a partir de um Mac ligado ao aparelho. Essa inspecção não disponibiliza por si só o servidor local deste computador Windows. Continua a faltar uma via privada validada para a aplicação, API e tempo real no iPhone, além do aparelho físico com Safari. [Inspecção de iOS e iPadOS pela Apple](https://developer.apple.com/documentation/safari-developer-tools/inspecting-ios)
