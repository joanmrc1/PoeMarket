# Spec: PoeMarket — suporte ao PoE1

Status: approved (02/12/2026): detecção automática + botão manual, coleta sempre,
filtros iguais aos do PoE2. Implementar **já**, usando a season atual do PoE1 (Covens)
para testes práticos antes de 11/12.

## Objective

Usar o mesmo coletor e o mesmo overlay para o **Path of Exile 1**: coletar preços,
mostrar as quedas e registrar compras e vendas, sem misturar os dados dos dois jogos.

- **Usuário:** só o dono do projeto, que joga um dos dois jogos por vez.
- O cálculo de quedas (`src/drops.js`), o lucro (`src/trades.js`) e o overlay já
  servem como estão. O trabalho fica na coleta, no banco e na escolha do jogo no overlay.

## API do PoE1: confirmada em 02/12/2026

O poe.ninja tem a mesma API para os dois jogos, só muda o prefixo:

| | PoE2 (atual) | PoE1 |
|---|---|---|
| Ligas | `/poe2/api/economy/leagues` | `/poe1/api/economy/leagues` |
| Preços | `/poe2/api/economy/exchange/current/overview?league=&type=` | `/poe1/...` (igual) |
| Moeda base (`core.primary`) | **divine** | **chaos** |
| Cotação (`core.rates`) | `chaos`: chaos por divine (≈13,4) | `divine`: divine por chaos (≈0,00588, ou seja, ≈170 chaos/div) |

- **Os preços do PoE1 vêm em chaos.** O coletor converte para divine antes de gravar
  (`price_div = primaryValue × rates.divine`, `chaos_per_div = 1 / rates.divine`).
  Assim o banco, as quedas e o lucro continuam todos em divine.
- **Ligas com o mesmo nome nos dois jogos:** `Standard` e `Hardcore` existem nos dois.
  Por isso o banco precisa saber de qual jogo é cada linha.
- **Tipos do PoE1 com dados** (sondados na liga Covens; os nomes são diferentes dos do PoE2):
  `Currency` (108, incluindo os Catalysts), `Fragment` (66), `Fossil` (25),
  `Resonator` (4), `Oil` (16), `Essence` (98), `DeliriumOrb` (11), `Omen` (12),
  `Tattoo` (53), `Artifact` (4), `DivinationCard` (386), `Runegraft` (31),
  `AllflameEmber` (11), `Astrolabe` (10).
  Scarabs e Incubators não responderam com nenhum nome testado. Assim como no PoE2,
  a lista será sondada de novo a cada season.

## Behavior

1. **Coletor:** a cada 5 min, coleta **os dois jogos** (todas as ligas softcore de
   troca de cada um, menos as permanentes, como hoje). São ≈15 chamadas a mais por
   ciclo (14 tipos × 1 liga), espaçadas como as atuais.
2. **Banco:** nova coluna `game` (`'poe1'` ou `'poe2'`) em `prices` e em `trades`. As
   linhas que já existem recebem `'poe2'`.
3. **Overlay: escolha do jogo** (ver Open Question 1). Os botões de liga, as
   oportunidades e as operações mostram só o jogo escolhido.
4. **Filtros de queda:** os mesmos valores em divine (≥20% vs 6h, até 5 div, volume
   ≥1 div). Como no PoE1 o divine vale ≈170c, isso dá até ≈850c, um orçamento bem
   maior que no PoE2 (ver Open Question 3).
5. O formulário de compra e venda continua aceitando chaos ou divine, com a cotação
   do jogo escolhido.

## Project Structure (mudanças)

```
src/ninja.js      → fetchLeagues(game), fetchOverview(game, league, type); normaliza o preço para divine
src/collector.js  → CONFIG.types por jogo; um ciclo coleta os dois jogos
src/db.js         → coluna game em prices e trades (migração com ALTER TABLE)
src/drops.js      → leagues/currentDrops recebem o jogo
src/trades.js     → recordTrade/positions recebem o jogo
overlay/          → seletor ou detecção do jogo
test/             → conversão chaos→divine do PoE1, separação por jogo
```

## Testing Strategy

- `node:test`: a normalização do PoE1 (um preço em chaos vira o valor certo em
  divine), quedas e operações separadas por jogo (mesma liga `Standard` nos dois),
  e a migração preservando os dados atuais como `poe2`.
- **Teste manual:** `npm run collect-once` grava linhas dos dois jogos, e o overlay
  mostra as quedas do PoE1 com o PoE1 aberto.

## Boundaries

- **Ask first:** esta SPEC muda a tabela `prices` (coluna `game`). A aprovação desta
  SPEC conta como a autorização.
- **Always:** fazer backup de `data/poemarket.db` antes de migrar; `npm test` antes de commit.
- **Coletor em produção:** cada passo mantém a coleta do PoE2 funcionando; backup do banco antes de migrar.
- **Never:** perder ou reescrever o histórico já coletado; ler a memória do jogo.

## Success Criteria

- [x] O coletor grava preços dos dois jogos, com os do PoE1 convertidos para divine.
- [x] Os dados atuais continuam lá, marcados como `poe2`.
- [x] O overlay mostra só o jogo ativo, inclusive na liga `Standard`, que existe nos dois.
- [x] As operações do PoE1 e do PoE2 não se misturam no lucro.
- [x] Os testes passam.

**Verificação (05/12/2026):**
- Banco: 45.254 linhas `poe1` (Covens) desde 02/12 22:56 UTC, convertidas para divine
  (1 chaos ≈ 0,00557 div com ≈179,7 c/div). 67.820 linhas `poe2`. Nenhuma linha sem `game`.
- Backup pré-migração: os 20.464 preços e os 4 trades estão no banco atual, todos como `poe2`.
- Overlay: todas as consultas (ligas, quedas, últimos preços, cotação, posições, gravação
  de trade) filtram por `game`. Os testes cobrem a mesma liga nos dois jogos e os trades
  separados. A detecção do PoE1 foi testada com o jogo aberto em 02/12.
- `npm test`: 30/30.

## Out of Scope

- Ligas hardcore e permanentes (igual ao PoE2).
- Itens não empilháveis (únicos, gemas com qualidade, mapas): a API de exchange não os cobre.
- Rodar dois jogos ao mesmo tempo.

## Decisions (02/12/2026)

As três propostas abaixo foram aceitas.

1. **Como o overlay sabe o jogo?**
   - **(a) Detecção automática + botão manual (proposta).** Ao abrir o overlay
     (`Ctrl+Shift+M`), ele verifica qual jogo está rodando pela **pasta do
     executável**, porque o nome do processo não basta. Hoje o PoE2 roda como
     `PathOfExileSteam.exe` em `...\Path of Exile 2\`, e o PoE1 da Steam usa nomes
     parecidos. Os botões "PoE1 / PoE2" mostram o jogo detectado, e você pode trocar
     manualmente, por exemplo para ver o mercado do outro jogo.
   - **(b) Só manual.** Os botões "PoE1 / PoE2" e o overlay lembra a última escolha.
     É mais simples e não tem erro de detecção, mas você precisa lembrar de trocar.
   - (c) Só automático: sem um botão de troca, não dá para olhar o outro jogo.
2. **O coletor deve coletar o PoE1 sempre, ou só quando você estiver jogando?**
   Proposta: **sempre**, porque a média de 6h precisa de histórico. Se ele começar a
   coletar só quando você abrir o jogo, as quedas só aparecem horas depois.
**Atualização (02/12/2026):** a queda mínima do PoE1 passou para **10%** (`GAME_CONFIG` em `src/drops.js`), a pedido do usuário, para os testes práticos. O PoE2 continua em 20%. A detecção do PoE1 foi testada com o jogo aberto e funcionou.

3. **Filtros do PoE1:** manter "até 5 div / volume ≥1 div" ou usar valores próprios
   (ex.: até 2 div)? Proposta: manter e ajustar depois de uma semana de dados, como
   foi feito no PoE2.
