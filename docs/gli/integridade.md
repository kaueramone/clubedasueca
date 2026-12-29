# Revisão de mesas repetidas

Este controlo local apoia a investigação entre jogadores prevista na [matriz de preparação para a GLI-19](matriz.md), secções 6.13 e A.8.3. O estado é **parcial**. A frequência de encontros ajuda a seleccionar casos para revisão humana. Uma dupla de amigos, poucas mesas abertas ou horários semelhantes podem produzir o mesmo sinal. Nenhuma regra desta página bloqueia contas, altera resultados ou movimenta créditos.

## O que o painel conta

Em **Administração → Integridade das mesas** (`/admin/integrity`), a consulta usa a hora da base de dados. Inclui mesas terminadas com abertura nas últimas 168 horas e quatro lugares válidos. O início e o fim da janela são inclusivos. A página mostra os horários de abertura em Maputo. Mesas incompletas ou com equipas inconsistentes aparecem no total de exclusões.

O limiar experimental é de **cinco mesas por padrão**. Foi escolhido para a homologação local. A calibração com a operação e o laboratório continua pendente.

| Sinal | Regra de contagem |
|---|---|
| Mesma dupla | Duas contas na mesma equipa, independentemente do lado e da ordem dos lugares. |
| Adversários repetidos | Duas contas em equipas opostas, mesmo quando mudam de parceiro. |
| Mesmas duas duplas | Os mesmos quatro participantes com as mesmas parcerias. Trocar os lados mantém o confronto. Trocar parceiros cria um confronto distinto. |

Uma mesa contribui com duas parcerias, quatro pares de adversários e um confronto. Por exemplo, cinco jogos consecutivos com as mesmas duas duplas geram sete sinais sobre as mesmas cinco mesas. Os totais indicam padrões e não devem ser somados para estimar casos ou pessoas.

Mostram-se até 20 padrões por categoria, por frequência e depois por recência. Cada padrão inclui cinco referências de mesa com hora de abertura e lugares. Os lugares 1 a 4 no painel correspondem às posições 0 a 3 nos registos de jogo. Os lugares 1 e 3 formam a equipa A, os lugares 2 e 4 a equipa B. A dupla pode aparecer em lugares diferentes nas referências seguintes.

## Como conduzir a revisão

1. Abra o detalhe do sinal. Registe a janela consultada, a categoria, a contagem e as referências pertinentes no processo de revisão autorizado. Agrupe padrões que descrevam os mesmos encontros antes de abrir processos separados.
2. Peça a um revisor autorizado que confira os lugares em `demo_seat_taken` e a sequência de jogo pelos identificadores das mesas. Considere escolhas de mesa, convites, jogadas automáticas, interrupções e disponibilidade de alternativas. Se faltar uma evidência, registe a lacuna. A repetição isolada é insuficiente para concluir que houve combinação de resultados.
3. Registe as hipóteses consideradas, incluindo explicações inocentes, a decisão fundamentada, a data e o responsável. Encaminhe suspeitas sustentadas para segunda análise independente. Mantenha um canal de contestação e preserve apenas a evidência autorizada para o caso.

O painel é de consulta. O registo formal de casos, o acompanhamento da decisão e a contestação ainda precisam de um processo operacional validado. Esta consulta também não detecta identidades relacionadas, assistência externa, estratégia de jogo ou contacto entre participantes. Grupos que não atinjam o limiar podem exigir revisão por outras razões, incluindo denúncias.

## Acesso e dados

A [acção administrativa](../../src/app/admin/actions.ts) verifica identidade, função, bloqueio da conta e segundo factor antes de criar o cliente privilegiado. A [função SQL](../../supabase/migrations/20261229170858_fair_play_triage.sql) é de leitura, com privilégios do invocador. Entre os papéis da aplicação, apenas `service_role` pode executá-la. As contas de navegador não recebem esse privilégio, mesmo nos perfis administrativos.

O agrupamento usa os identificadores das contas apenas dentro da consulta. O resultado omite esses identificadores, alcunhas, contactos, mensagens, documentos, mãos e saldos. As referências de mesa e lugares permitem cruzamentos com registos restritos e devem permanecer no âmbito da investigação. Não se cria uma lista persistente de pessoas sinalizadas.

## Verificação isolada

Execute `node tests/fair-play.cjs` na raiz do projecto. O [teste](../../tests/fair-play.cjs) cria uma base PGlite em memória, instala as migrações locais e usa lugares sintéticos. Verifica a recusa dos papéis de navegador, a consulta numa transacção de leitura, as barreiras de acesso administrativo, as fronteiras de contagem, a alteração de parceiros, a exclusão de mesas inválidas, os limites de referências e a ausência de identificadores das contas no resultado.

O ensaio não mede falsos positivos em tráfego real, não exercita o serviço Auth remoto e não constitui certificação. Medir a consulta com volumes representativos de sete dias e rever os limiares com casos simulados conhecidos antes de a adoptar operacionalmente.
