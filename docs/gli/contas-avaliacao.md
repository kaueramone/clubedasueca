# Contas de avaliação local

Este kit cria uma sessão de demonstração de até 45 minutos num projeto Supabase descartável. Os quatro jogadores e os dois revisores são fictícios. Todos começam sem documento. Use apenas créditos de teste, fotografias artificiais e dados inventados. Não abra o serviço à Internet e não o use contra uma base com contas reais.

| Perfil | Acesso |
| --- | --- |
| Jogador Um, Dois, Três e Quatro | Segurança e limites, perfil e envio do próprio documento. A entrada numa mesa e a adição de créditos dependem da aprovação. |
| Revisor Um e Dois | Administração após confirmação do segundo fator. Cada um pode examinar o envio de outro titular. A anulação de uma partida suspensa exige intervenientes distintos. |

Os revisores têm o papel administrativo da aplicação durante a demonstração. O acesso inclui outras funções administrativas. Por esse motivo o kit recusa uma base que já contenha contas, mesas ou ficheiros. Os nomes são os indicados na tabela e a data de nascimento de cada titular é 1 de janeiro de 1990.

## Preparação

São necessários Node.js, as dependências do projeto, o pacote `postgres` disponível no ambiente de testes local, WSL com Docker no Windows ou Docker em Linux, Playwright e Chromium. Aponte `SUECA_PLAYWRIGHT` para o pacote `playwright-core` se este estiver fora das dependências locais. Se necessário, indique o executável em `SUECA_CHROMIUM`. Para os modos com janelas use o Chromium completo. A versão sem interface serve para o modo `check`.

1. Verifique que não há ensaio de carga ou outra instância de homologação em curso. Execute `npm run local:start-mfa`.
2. Defina `SUECA_LOCAL_DIR` com o diretório descartável devolvido pelo comando. Em PowerShell use `$env:SUECA_LOCAL_DIR='...'`, substituindo as reticências pelo caminho exato.
3. Na raiz do projeto, execute os comandos seguintes. Não provisione as 140 contas de carga nesta instância.

```powershell
node tests/local-supabase.cjs prepare
node tests/gli-candidate.cjs install
node tests/gli-evaluation.cjs check
```

O último comando cria uma cópia temporária do Next.js e seis contextos isolados de Chromium. A aplicação corre apenas no endereço local e o servidor recebe a chave de serviço depois da compilação. As palavras-passe são aleatórias e os dados de sessão não são exportados pelo kit. Cada utilizador recebe o seu próprio fator TOTP. A confirmação de elegibilidade é efetuada automaticamente no cenário fictício.

## Modos de execução

Escolha **um modo por instância vazia**. Após a revogação, os registos de auditoria e as contas bloqueadas ficam na instância até à sua destruição.

- `node tests/gli-evaluation.cjs check` executa o percurso automático sem janelas. Verifica a recusa de acesso com um só fator, confirma TOTP nas seis interfaces e testa a separação de permissões. O primeiro jogador envia uma imagem JPEG artificial. O ensaio verifica a recusa de créditos antes do envio e enquanto a revisão está pendente. Um segundo jogador tenta consultar o pedido e deve receber uma recusa. Um revisor confirma a decisão com o próprio segundo fator e o jogador adiciona 50 créditos fictícios. A prova termina com a reconciliação de uma só transação, o saldo final de 150 e a revogação das seis contas.
- `node tests/gli-evaluation.cjs open` abre as seis janelas para uma demonstração. As aplicações de autenticação são simuladas localmente com os segredos efémeros gerados para cada conta. As páginas de perfil e de revisão ficam disponíveis sem exigir um telemóvel. Os documentos começam em falta e cabe ao operador simular o envio e a decisão.
- `node tests/gli-evaluation.cjs manual` deixa a inscrição e a confirmação dos fatores ao operador. Use um autenticador exclusivo de teste. Elimine cada entrada do autenticador no fim da sessão.
- `node tests/gli-evaluation.cjs revoke` permite retomar a revogação se o processo tiver sido interrompido. A operação verifica a marca protegida do lote e os endereços fictícios antes de bloquear as contas.

A leitura do documento é manual. Para uma demonstração interativa, abra o perfil do jogador, escolha o tipo de documento e use uma imagem de teste identificada como fictícia. Para o passaporte basta uma imagem. Para cartões, use duas faces distintas. Use um número de teste exclusivo por conta, país emissor `MOZ`, o nome do perfil, a data de nascimento acima e validade futura. Confirme a autorização e envie. Na janela do revisor atualize a fila, abra o pedido, registe a decisão e volte a consultar o estado no perfil.

## Encerramento

No modo assistido mantenha o processo aberto até terminar. Use `Ctrl+C` para encerrar antecipadamente. A contagem de 45 minutos começa quando as seis janelas estão preparadas e depende da execução do processo. O kit fecha o navegador e o servidor, remove os privilégios administrativos do lote, bloqueia os novos acessos e elimina as sessões de autenticação. Confirme `"revoked":6` no resultado. Se o processo for terminado à força, execute `revoke` com o mesmo diretório.

Elimine a instância descartável com `npm run local:stop` no fim de cada avaliação, incluindo após uma falha. Uma sessão revogada pode ter emitido tokens de acesso ou ligações assinadas ainda válidos até à expiração. O encerramento do projeto remove os serviços e dados temporários. Não guarde ficheiros de sessão, códigos, QR, fotografias, ligações assinadas ou capturas do navegador no dossiê.

O relatório agregado de uma execução bem-sucedida confirma o percurso técnico testado. Uma imagem artificial não comprova autenticidade, presença física ou aceitação das regras pela GLI. A verificação isolada `node tests/gli-evaluation-fixtures.cjs` usa PostgreSQL temporário e um simulador do serviço de autenticação. A execução `check` é necessária para avaliar as interfaces e os serviços locais em conjunto.
