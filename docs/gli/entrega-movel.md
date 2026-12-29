# Recuperação do saldo e das conversas

A [homologação local](homologacao-local.md) encontrou avisos privados em falta no arranque do Realtime. A alteração cobre o saldo do cabeçalho, a conversa directa aberta e as dez mensagens da comunidade. Mantém as regras de acesso, autoria e moderação. O suporte continua a usar a sua própria conversa.

## Comportamento do cliente

- O cliente inicia a subscrição antes de pedir o histórico ou o saldo. Se a adesão demorar mais de 900 ms, faz uma leitura enquanto espera. A confirmação `SUBSCRIBED` provoca uma nova leitura, também após uma reconexão.
- Uma única verificação adicional ocorre entre 1,8 e 2,4 segundos depois de cada adesão. O intervalo varia para distribuir os pedidos. O cliente agrupa eventos de regresso ao separador e à rede durante 150 ms. Suspende novas leituras em segundo plano ou sem ligação.
- Cada recurso tem no máximo uma leitura em curso. Quando chega outro pedido, o cliente descarta a resposta ultrapassada e repete a leitura uma vez para o conjunto de avisos pendentes. Os eventos de carteira provocam uma consulta do saldo autorizado. O valor incluído num aviso atrasado nunca se sobrepõe ao saldo actual.
- O chat combina as mensagens que chegaram durante a leitura com o histórico autorizado, elimina repetições por identificador e ordena por instante até ao microssegundo e, em caso de empate, por identificador. Mudar de contacto invalida as respostas da conversa anterior.

## Evidência e limites

`node tests/platform-ux.cjs` passou sem rede, com relógio, respostas e eventos simulados. Abrangeu arranque demorado, perda de um aviso inicial, interrupção e regresso da rede, respostas antigas, eventos repetidos, mudança de contacto, mensagens simultâneas e um minuto simulado sem consultas periódicas. O teste também confirmou que uma actualização autorizada da comunidade remove entradas antigas ausentes do novo histórico.

A verificação adicional cobre uma janela limitada. Um aviso perdido mais tarde pode continuar em falta até ao próximo regresso, envio ou restabelecimento da ligação. O histórico directo usa a acção actual sem paginação. As acções de leitura podem devolver uma lista vazia quando ocorre um erro. Confirmar conversas longas, políticas de acesso e o custo de várias reconexões simultâneas em ensaio prolongado. Ainda falta repetir a perda de rede num telemóvel real e medir os tempos de recuperação.
