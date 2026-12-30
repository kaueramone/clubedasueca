# Disponibilidade pública por HTTPS

Em **30 de dezembro de 2026, das 11h04m09 às 11h04m14 UTC**, os nove nomes de produção responderam à consulta da página inicial. Os [11 pedidos anónimos](evidencias/servico-publico.json) devolveram HTTP 200 directamente, com TLS 1.3, certificado válido para o nome pedido e sem `Set-Cookie`. A amostra incluiu os termos e a privacidade no domínio principal. A resolução de nomes passou pelo sistema operativo de uma só máquina.

| Nome consultado | Página inicial, em ms | Validade do certificado observado até, em UTC |
|---|---:|---|
| clubedasueca.co.mz | 675 | 1 de março de 2027 |
| www.clubedasueca.co.mz | 536 | 21 de fevereiro de 2027 |
| clubedasueca.pt | 364 | 17 de fevereiro de 2027 |
| www.clubedasueca.pt | 491 | 19 de fevereiro de 2027 |
| clubedasueca.com.br | 540 | 15 de fevereiro de 2027 |
| www.clubedasueca.com.br | 355 | 16 de fevereiro de 2027 |
| clubedasueca.com | 399 | 18 de fevereiro de 2027 |
| www.clubedasueca.com | 428 | 15 de fevereiro de 2027 |
| clubedasueca.vercel.app | 349 | 29 de março de 2027 |

Os termos demoraram 400 ms e a privacidade 362 ms. A mediana dos 11 pedidos foi **400 ms**, desde o início do pedido até à leitura do último byte de HTML. Os corpos totalizaram 739 510 bytes. O volume exclui cabeçalhos, transporte, estilos, imagens e scripts. O resultado não mede o tempo de apresentação da página num aparelho.

## Alcance e critério

O [verificador](../../tests/gli-hosted-edge.cjs) faz um pedido GET por destino, em sequência, com limite de 12 segundos por pedido. Usa uma nova ligação TLS com validação da cadeia de confiança e do nome. Não segue redireccionamentos nem aceita um domínio fornecido pelo operador. Um domínio secundário pode redireccionar a raiz para outro nome da lista por HTTPS, desde que a cadeia observada termine numa página válida e sem ciclos. O domínio principal tem de servir directamente as três páginas.

O teste confirma os marcadores da página inicial, a pergunta de idade e o acesso ao treino. Nos termos, procura a regra de cancelamento da mesa em espera. Na privacidade, procura a referência ao Pwned Passwords **no texto**, sem consultar esse fornecedor. Verifica que as páginas HTML indicam `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` e `Referrer-Policy: strict-origin-when-cross-origin`.

Não há autenticação, envio de formulários, execução de JavaScript, recolha de cookies, consulta de áreas privadas ou chamada de API administrativa. Os dados guardados limitam-se aos destinos públicos, resultados booleanos, códigos, tempos, versão de protocolo, validade do certificado e tamanho do corpo. Não são guardados endereços IP, certificados, HTML, cabeçalhos em bruto ou identificadores de contas.

## Repetir e conferir

Usar Node.js 24 na raiz do projecto. Os dois comandos seguintes funcionam sem rede. O primeiro testa casos simulados de falha e redireccionamento. O segundo verifica estrutura, cobertura, resultados e soma dos tamanhos da amostra guardada. A validade dos certificados é comparada com o fim da observação, para preservar a prova após uma renovação.

```powershell
node tests/gli-hosted-edge.cjs
node tests/gli-hosted-edge.cjs --verify
```

Para fazer uma nova medição, confirmar primeiro a atribuição actual dos nove domínios. O comando seguinte é o único que contacta o serviço. Emite o JSON para a saída normal, sem substituir a amostra anterior. Guardar a nova medição com data, posto de observação e revisão em avaliação. Um resultado `REVIEW` termina com código 1 e requer investigação.

```powershell
node tests/gli-hosted-edge.cjs --live
```

Se falhar um nome, verificar a atribuição do domínio e o estado do certificado com o responsável. Se falhar uma página, comparar a revisão e os cabeçalhos esperados com a última publicação validada. Preservar a observação inicial. Não alterar DNS, renovar certificados manualmente ou repor a aplicação com base numa medição isolada.

## DNS dos dois domínios de envio

Em 30 de dezembro de 2026 às 11h07 UTC, os [dez resultados de correio](evidencias/correio-dns.json) coincidiram com os dois ficheiros de configuração de `supabase/email-dns`. O [verificador de DNS de correio](../../tests/gli-mail-readiness.cjs) consultou apenas os cinco pares de nome e tipo indicados abaixo em cada domínio. Não contactou o fornecedor, não abriu ligações SMTP e não utilizou destinatários.

| Nome relativo e tipo de registo | Verificação | clubedasueca.co.mz | clubedasueca.pt |
|---|---|---|---|
| `resend._domainkey` TXT | DKIM, incluindo maiúsculas e minúsculas da chave publicada | Confere | Confere |
| `send` MX | Destino e prioridade no subdomínio de envio | Confere | Confere |
| `send` TXT | SPF, preservando a sequência dos mecanismos | Confere | Confere |
| `rsend` CNAME | Destino configurado | Confere | Confere |
| `_dmarc` TXT | DMARC, com a política prevista de observação `p=none` | Confere | Confere |

O programa junta os fragmentos de cada TXT e compara o conteúdo com a referência. Uma resposta em falta, diferente, múltipla ou indisponível exige revisão. O campo `source` é o SHA-256 dos dois ficheiros normalizados em LF, primeiro Moçambique e depois Portugal. A prova conserva apenas o resumo conjunto, nomes, tipos, resultados, contagem e horas. Não inclui chaves ou valores dos registos.

Estes dois comandos validam localmente os casos de teste e o resultado guardado.

```powershell
node tests/gli-mail-readiness.cjs
node tests/gli-mail-readiness.cjs --verify
```

Para repetir exclusivamente as dez consultas DNS e imprimir uma nova medição, executar `node tests/gli-mail-readiness.cjs --live`. Qualquer divergência produz `REVIEW` e código de saída 1. Conferir os dados aprovados com o responsável antes de alterar uma zona. A política DMARC observada não pede rejeição de mensagens. A comparação não valida o TTL, a assinatura de uma mensagem, a recepção de correio no domínio principal ou a entrega de um email de recuperação.

## Limites para a continuidade

Estas amostras comprovam a resposta pública e a correspondência dos registos de envio naquele momento. Não testaram a alteração ou recuperação da zona DNS, propagação em vários operadores, renovação de certificados, comutação de tráfego, recepção de alertas, entrega de correio ou restauro do serviço alojado. A identificação de conteúdo não demonstra a equivalência integral do código ao commit. A [reconstrução da aplicação](recuperacao-aplicacao.md) e o [restauro de dados e ficheiros](infraestrutura-restauro.md) continuam a ser provas locais independentes. As [decisões de continuidade](decisoes.md) permanecem abertas.
