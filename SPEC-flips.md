# Spec: PoeMarket: flips (calculadora + coleta da GGG)

Status: aprovado (05/12/2026): começar pela calculadora e adicionar a coleta da GGG.
Base: os dois vídeos "Zero To Mirror" em `docs/ideas/` (PoE1 Covens e PoE2 Forbidden Rites).

## Objective

Ajudar a fazer **flips** no Currency Exchange do jogo, nos dois jogos:

1. **Flip de spread:** comprar e vender o mesmo par. Ex.: comprar Wisdom a 90 por 1 Exalt
   e vender a 63 por 1 Exalt, ganhando ~30% por volta.
2. **Flip entre moedas:** comprar numa moeda e vender em outra. Ex.: Sibilant Catalyst
   comprado por 140 Exalt e vendido por 6,25 Chaos (= 175 Exalt com 1c = 28ex), ~25%.

O que importa é **margem % × volume** (velocidade de venda). Hoje essa conta é feita na
calculadora do Windows, com o jogo parado.

**Limite dos dados:** nenhuma API mostra o livro de ordens ao vivo (os 99:1 e 63:1 da
tela). A API oficial da GGG só dá a faixa de preço de cada par **da hora que passou**.
Por isso a V1 é uma calculadora, e a coleta da GGG prepara a futura lista de mercados.

## V1a: calculadora de flip (aba "Flip" no overlay)

- **Entradas**, pelo teclado na tela (o overlay nunca pega o foco):
  - **Compro:** `[valor] [moeda] por [qtd]` (ex.: 1 ex por 90)
  - **Vendo:** `[valor] [moeda] por [qtd]` (ex.: 1 ex por 63)
  - Moedas: **chaos, exalt, divine** (as moedas de troca dos dois jogos). A qtd começa em 1.
- **Saída:**
  - **Margem %** = (venda por unidade ÷ custo por unidade) − 1, com as duas pontas
    convertidas para divine. Em verde se positiva, em vermelho se negativa.
  - **Lucro por volta** (na qtd de compra), na moeda de compra e em chaos ou div.
  - **Cotações usadas** ("1 div = 466 ex = 11,6 c"), com a hora da coleta.
- **Cotações:** o último preço do poe.ninja de `exalted` e `chaos` na liga escolhida.
  1 divine = 1 / `price_div`. Não precisa de dado novo.
- **Fora da V1a:** registrar o flip em Operações (precisaria escolher o item) e o custo em
  ouro da ordem (não há dado disponível).

## V1b: coleta da API da GGG

**Endpoint** (público, sem credencial, testado em 05/12/2026):
`GET https://web.poecdn.com/api/currency-exchange[/poe2]/<unix da hora>`. Sem realm = PoE1 PC.

- Pedir a hora X devolve a hora que começa em X e `next_change_id` = X + 3600.
- **A hora atual responde 404.** A GGG avisa que muitos 4xx seguidos podem bloquear o acesso.
  Por isso, **só pede uma hora 5 min depois que ela fecha** e nunca repete um 404 no mesmo ciclo.
- O histórico vai até julho/2024.

**Coleta contínua:** a cada ciclo do coletor (5 min), para cada jogo, se a próxima hora
já fechou, busca, grava e avança o cursor. Isso dá no máximo 1 chamada por hora por jogo.

**Backfill:** `npm run cx-backfill -- <dias>` (padrão 7) preenche as horas passadas, com
≥2 s entre as chamadas.

**O que gravar:** só as ligas da season (mesma regra de `seasonLeagues`, e sem ligas
privadas `(PL…)`) e só pares com volume > 0. Isso dá ~1000 pares por hora por jogo,
~50 mil linhas por dia.

### Banco (tabelas novas; as tabelas atuais não mudam)

```
cx_markets(game, hour_ts, league, item_a, item_b,       -- ids sem o prefixo "Metadata/Items/"
           vol_a, vol_b, lo_a, lo_b, hi_a, hi_b,         -- volume_traded, lowest_ratio, highest_ratio
           lo_stock_a, lo_stock_b, hi_stock_a, hi_stock_b,
           PRIMARY KEY (game, hour_ts, league, item_a, item_b))
cx_cursor(game PRIMARY KEY, next_id INTEGER)             -- próxima hora a pedir (unix)
```

`INSERT OR IGNORE`: rodar a mesma hora duas vezes não duplica nada.

**Leitura das cotações:** `{a: 168, b: 1}` = 168 de A por 1 de B. A GGG não define o que
"lowest" e "highest" medem. Pelos dados, são a faixa de preço das trocas na hora (o Divine
de 168 a 190 chaos bate com o poe.ninja). Em pares com pouco volume há valores absurdos.

## Project Structure

```
src/flip.js         → rates(lastPrices) e flipResult(compra, venda, rates): conta pura
src/ggg.js          → fetchHour(game, id), marketsToRows(json, game, leagues)
src/candidates.js   → V2: flips entre moedas a partir de cx_markets
src/names.js        → V2: nomes dos ids da GGG (RePoE) em cx_names
src/db.js           → tabelas cx_markets e cx_cursor
src/collector.js    → no ciclo: coleta a próxima hora fechada da GGG
scripts/cx-backfill.js
overlay/            → aba Flip (reusa o teclado), IPC 'rates'
test/flip.test.js, test/ggg.test.js, test/fixtures/cx-*.json
```

## Testing Strategy

- **flip:** os dois exemplos dos vídeos dão a margem certa (Wisdom 90→63 = +42,9%,
  Catalyst 140ex → 6,25c com 1c = 28ex = +25%). Também: prejuízo fica negativo, falta de
  cotação vira erro claro, qtd ≠ 1.
- **ggg:** a fixture vira linhas (ids sem prefixo, filtros de liga e de volume), o cursor
  avança, não pede a hora atual, e gravar duas vezes não duplica.
- **Manual:** abrir o overlay e conferir o exemplo do Wisdom. Rodar o backfill de 1 dia e
  ver as linhas no banco.

## Boundaries

- **Always:** respeitar a GGG (horas fechadas, nada de 404 em loop, ≥2 s no backfill,
  User-Agent identificado); `npm test` antes de commit; backup do banco antes da primeira
  migração.
- **Never:** automatizar ordens no jogo; ler a memória do jogo; usar endpoints não documentados.

## Success Criteria

- [x] A aba Flip calcula os dois exemplos dos vídeos com as cotações da liga escolhida.
      (05/12, no overlay real: Wisdom 1 ex/90 → 1 ex/63 = +42,9%. O Catalyst 140 ex →
      6,25 c dá +66,7% porque hoje 1 c = 37 ex, e não 28 como no vídeo.)
- [x] O coletor grava cada hora fechada da GGG dos dois jogos, sem pedir a hora atual.
      (05/12 04:10 UTC: hora 03h, 1082 pares PoE2 e 937 PoE1; uma segunda rodada na
      mesma hora não chamou a GGG.)
- [x] O backfill preenche os últimos 7 dias.
      (05/12: 168 horas por jogo, de 28/11 04h a 05/12 03h UTC, sem buracos e sem falhas;
      184.536 linhas PoE2 e 168.973 PoE1. A hora que já existia foi pulada.)
- [x] Os testes passam. (05/12: 47/47.)

## V2: mercados candidatos (aba "Mercados" no overlay)

Feita em 05/12/2026, com os 7 dias do backfill.

**O que os dados permitem ver:** como `cx_markets` são trocas que aconteceram, a faixa
mínima/máxima da hora quase não mostra o spread do livro (Wisdom↔Exalt: 60 a 60). O sinal
que aparece é o **flip entre moedas**: o mesmo item negociado a preços diferentes em chaos,
exalt e divine. Por isso a V2 lista esse tipo de flip. O flip de spread continua na calculadora.

**Conta** (`src/candidates.js`):

- **Preço da hora** = volume da moeda ÷ volume do item (média das trocas). É bem mais
  estável que o lowest/highest, que tem valores absurdos.
- **Cotação da hora:** dos próprios pares chaos↔div e exalt↔div da GGG. Batem com o poe.ninja.
- **Margem da hora** = preço de venda em div ÷ preço de compra em div − 1, para cada
  direção (comprar em X, vender em Y).
- **Margem** = mediana das horas em que o item trocou nas duas moedas. **Volume** = soma,
  hora a hora, do lado mais fino (é ele que limita o flip). **Ordem** = margem × volume.
- **Filtros:**
  - margem ≥ 5%;
  - presente em ≥ 25% das horas da janela (recorrente, não um caso isolado);
  - margem ≤ 100%, porque acima disso são erros de digitação ou mercados vazios
    (ex.: uma essência "vendida" por 3.000.000%).

**Tela:** janela de 24h ou 7 dias. Colunas: Item, Compra, Vende, Margem e Vol./dia.
O preço aparece no formato do jogo ("8.68 div", ou "1 c por 30" quando o item é barato).
Tocar numa linha abre o mercado na aba Flip, que refaz a conta com a cotação de agora.

**Nomes:** a API da GGG só dá ids. Os nomes vêm do RePoE (export público da lista de itens do
jogo; em 05/12 nomeou 100% dos ids negociados), na tabela `cx_names`. O coletor só baixa
quando aparece um id sem nome (liga nova), no máximo 1 vez por dia por jogo. Até lá, o
nome é o id separado em palavras.

**Achado nos dados (05/12):** no PoE2, quase todo item sai mais barato em chaos que em divine
(Omen of Light 126 c = 10,1 div, vendido a 12,8 div). A conta usa a cotação média chaos↔div
da hora (12,5 c). Converter de volta custa a faixa desse par (11 a 13 c), então o lucro real do
ciclo é menor que a margem mostrada. É preciso conferir no jogo antes de girar volume.

### Critérios da V2

- [x] A aba lista os mercados com margem recorrente nos dois jogos, com nomes legíveis.
      (05/12: PoE2 Fracturing Orb 80 c → 8,68 div, +28,7%; PoE1 Stacked Deck 4,1 c → 1 div
      por 41, +9,5%.)
- [x] Tocar numa linha abre o par na calculadora. (Fracturing: +35,7% com a cotação de agora.)
- [x] O coletor busca nomes só quando falta algum.
- [x] Os testes passam. (05/12: 56/56.)
- [x] Conferir no jogo um candidato do topo (preço no livro, conversão de volta).
      (05/12, Fracturing Orb, preços pegos no livro: 89 c a compra, 7,5 div a venda, 10,59 c/div
      a conversão. O ciclo dá **−10,8%**; a aba mostrava +28% pela média das trocas.
      Conclusão: a margem só vale **com ordens** que executam perto do preço médio. Pegar o
      livro paga a faixa de cada conversão (c↔div ~18%).)
- [x] A margem passa a se chamar **"C/ ordens"**, e a aba mostra a faixa típica de cada par de
      conversão (mediana da janela, lowest vs highest da hora). A faixa do c↔div (18%) bate com
      o jogo. Nos pares com exalt ela fica maior, por causa de trocas fora da curva.
- [x] Teste com ordens no jogo (05/12): 2 Fracturing, 160 c → 17 div → 204 c, **30 min por
      etapa** (ciclo de 1h30). Confirmou a margem "C/ ordens".
- [x] **Lucro/h** = margem × giro do ciclo ÷ tempo do ciclo, e a lista passa a ser ordenada por ele.
      - **Giro:** unidades inteiras que cabem no capital, limitadas a 10% do volume do mercado
        no ciclo. Os 10% são um chute, a ajustar se ordens grandes não executarem.
      - **Botões:** capital 5/20/100 div e ciclo 1h/1h30/3h, que ficam salvos.
      - **Conferência:** com 20 div, a Fracturing dá 2 un. e 2,6 div/h, o mesmo do teste no jogo
        (+44 c em 1h30 ≈ 2,5 div/h).

### Melhorias da aba Mercados (07/12)

- [x] **Volta: ordem | livro.** Na opção livro, a conversão de volta para a moeda da compra pega o
      livro em vez de esperar uma ordem. Cada margem perde a faixa do par (`(1 + m) / (1 + faixa) − 1`),
      e o ciclo fica 1/3 mais curto, porque são 2 etapas em vez de 3. Um mercado sem faixa conhecida
      ou com margem ≤ 0 sai da lista. (Dados de 07/12: Fracturing +28,1% com ordem e +8,4% pelo livro.
      O teste de 05/12, pegando o livro nas três etapas, deu −10,8%.)
- [x] **Estabilidade:** coluna "Horas" com as horas em que a margem foi ≥ 5% sobre as horas com troca
      nas duas moedas (ex.: 23/24). O tooltip mostra a margem do pior quarto das horas.
- [x] **Tendência:** ▲/▼ na margem quando a última hora da janela está 5 pontos ou mais acima ou
      abaixo da mediana. Sem seta quando o item não foi trocado nas duas moedas na última hora.
- [x] A tabela de 6 colunas cabe nos 460 px do overlay (conferido com print nos dois modos).
- [x] Os testes passam. (07/12: 64/64.)

### Quantidade do lote e fim da aba Operações (07/12)

- [x] **Qtd** ao lado do Capital, digitada no teclado na tela (abre ao tocar no campo, fecha no OK).
      Vazio = "auto", que é o comportamento anterior (um ciclo do que o capital e o mercado deixam).
- [x] Com Qtd, cada mercado mostra o **Lucro** do lote e o **Tempo** para girá-lo. O lote leva quantos
      ciclos forem precisos, cada um com até o que o capital e os 10% do mercado deixam, e a lista é
      ordenada por lucro ÷ tempo. O tooltip mostra os ciclos, o limite (capital ou mercado), o capital
      por ciclo e quanto o lote representa do que o mercado troca por hora. ⚠ quando passa de 100%.
      (07/12, 20 div de capital, 30 Fracturing: 10 ciclos de 3 un., 15h, +61 div, 74% do mercado/h.)
- [x] **A margem não muda com a quantidade:** os dados da GGG não têm a profundidade do livro. O tamanho
      aparece como tempo e fatia do mercado.
- [x] Aba **Operações** removida a pedido do usuário (o foco passa a ser o flip). Saíram a tela,
      `src/trades.js` e os testes dela. A tabela `trades` continua no banco com o histórico.
- [x] Os testes passam. (07/12: 58/58, já sem os 8 testes de Operações.)

### Livro do jogo lido da tela com F2 (07/12)

**Por quê:** os dados da GGG são médias de horas fechadas, sem profundidade. O painel do Currency
Exchange no jogo mostra o livro de agora (Available Trades e Competing Trades).

**Como:** F2 captura a tela principal, lê com o OCR do Windows (`src/ocr.ps1`, nada a instalar) e
interpreta em `src/book.js`. Primeiro uma leitura da tela inteira acha o painel (os cabeçalhos
"Ratio"/"Stock"); depois a tabela é lida ampliada 2× e 3×, e o topo (nomes) 2×.
- **Regras do painel** (conferidas em 3 prints de 07/12): ratio "a : b" = a do item que quero por b do
  que tenho, um dos lados é sempre 1. Available = ordens que posso pegar, da mais barata para baixo.
  Competing = ordens iguais à minha, da melhor para baixo. Stock = a moeda que o dono da ordem oferece.
  A última linha com < ou > soma o resto do livro.
- **Segurança da leitura:** valor que as duas leituras não confirmam, ou que quebra a ordem do livro,
  vira "?". O OCR erra mais deixando de ler do que lendo errado. Nos testes, nenhum ratio saiu errado e
  um estoque saiu errado em 0,1%.
- **Aba Flip:** card com o par lido, comprar já (livro), topo das ordens, spread de agora, a mediana
  da GGG 24h e a tabela lida.
- **Aba Mercados:** um mercado cujo livro do item foi lido há menos de 1h mostra 📷. A margem é refeita
  juntando-se à melhor ordem de cada passo (compra no topo dos compradores, venda no topo dos
  vendedores, conversão no topo dos vendedores ou, no modo livro, pegando o melhor comprador). Passo
  sem leitura usa a mediana da GGG. Ler só a conversão não refaz nenhum mercado.
- Leituras ficam na tabela `book_reads`. O overlay aparece em prints, mas sai da captura do F2 (`setContentProtection` ligado só durante a leitura; `npm run overlay:private` o deixa fora de todas).

### Critérios

- [x] F2 lê os dois prints de 07/12 em 1920×1080 em ~2,5–3,5 s (teste com a tecla de verdade e
      `POEMARKET_SCREEN` apontando para o print).
- [x] Fracturing ↔ Chaos: compra já 1:99, topo das ordens 1:95, spread 4,2%, +20% vs a mediana GGG.
      Divine ↔ Chaos: 11,60 / 11, spread 5,5%.
- [x] Com as duas leituras, a Fracturing na aba Mercados cai de +30% (mediana GGG) para 📷 +5,1%,
      e a própria GGG confirma: última hora +8,9%.
- [x] Os testes passam. (07/12: 69/69.)
- [ ] Testar no jogo: F2 com o painel aberto (Alt+F2 está tomado por outro programa no PC do usuário).

## Moedas da aba Mercados (07/12)

No início de liga quase não há chaos; exalted e divine circulam mais. A aba já compara as três
moedas, mas o topo da lista podia ficar só com chaos→divine.

- [x] Seletor **Moedas** (c / ex / div) na aba Mercados, guardado por jogo. Um mercado só aparece se compra e venda usam moedas marcadas. Pelo menos duas ficam marcadas.
- [x] Com chaos desligado, valores abaixo de 1 div aparecem em ex em vez de c.

## Ordens em números inteiros (07/12)

"0.135 c" por Vaal não se digita no jogo: as ordens são inteiras dos dois lados.

- [x] Compra e Vende mostram a ordem de um ciclo: "14 c por 82" e "526 ex por 82". O tamanho é o maior lote que o capital e 10% do mercado permitem (ou a Qtd, se for menor), entre 80% e 100% dele, escolhido pelo arredondamento que deixa mais lucro.
- [x] Arredonda para a ordem executar: paga pelo menos o preço médio, pede no máximo o preço médio.
- [x] Margem e Lucro/h são os da ordem arredondada. Sem ordem inteira possível, o preço por unidade aparece apagado e o lucro é 0.
- [x] Valores pequenos aparecem na moeda marcada mais barata (ex no PoE2, onde 1 c ≈ 32 ex).
