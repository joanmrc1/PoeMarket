# PoeMarket

## Problema
Como podemos entender o comportamento do mercado de moedas do PoE2 ao longo
de cada season, guardando um histórico que permita reconhecer padrões e
aproveitar oportunidades nas próximas?

## Direção escolhida
**Fase 1:** coletor em Node que grava os preços do poe.ninja no SQLite, marcando
cada leitura com o "dia da season". Começa a rodar o quanto antes, porque
dados não coletados se perdem para sempre. Roda no PC pessoal, que fica
ligado 24h.

**Fase 2:** overlay em Electron + React com oportunidades (queda ≥20% vs média 6h,
volume mínimo, até ~5 divine) e registro de operações.

**Fase 3:** relatório de revisão ao fim de cada season.

Objetivo principal: **entender o mercado**. Lucro é consequência. Sem prazo.

## Suposições a validar
- [ ] API do poe.ninja acessível e estável: rodar o coletor alguns dias
- [ ] Frequência real de atualização: medir nas primeiras 24h
- [ ] Preço do poe.ninja ≈ preço no jogo: comparar manualmente algumas moedas
- [ ] Padrões se repetem entre seasons: só dá para saber após 2+ seasons

## Escopo do MVP (Fase 1)
Dentro: coletor Node, SQLite, dia da season, gravar só quando o preço muda,
uma consulta simples via terminal para ver quedas.
Fora: qualquer interface gráfica.

## Não vamos fazer (e por quê)
- poe2scout: só se o poe.ninja falhar; antes disso é código duplicado
- Itens não empilháveis: difíceis de precificar, fora do objetivo
- Notificações e som: decidido que o alerta fica só no overlay
- Compra e venda automáticas: violam as regras da GGG
- Previsões: precisam de 2+ seasons de dados primeiro

## Decisões tomadas
- O coletor roda no PC pessoal, que fica ligado 24h (por causa da maresia).
  Mesmo assim, deve iniciar sozinho com o Windows e se recuperar de quedas
  de internet ou reinícios.

## Prazo
- Próxima season começa em **11/12/2026**. A Fase 1 (coletor) deve estar pronta
  e testada antes disso.
- Testes na season atual (de 01/12 a 10/12) para validar as suposições
  (API, frequência de atualização, preço do site vs. jogo).
