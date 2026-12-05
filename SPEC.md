# Spec: PoeMarket Coletor — V1

Status: approved (01/12/2026)

## Objective

Coletar e guardar continuamente os preços das moedas do Path of Exile 2 a partir
do poe.ninja, para construir um histórico próprio que permita **entender o
comportamento do mercado** ao longo de cada season.

- **Usuário:** só o dono do projeto, num PC Windows que fica ligado 24h.
- **Prazo:** pronto e testado antes de **11/12/2026** (início da próxima season).
  Até lá, roda na season atual para validar as suposições.
- **Por que primeiro:** os dados do início de cada season não podem ser
  recuperados depois. O overlay (Fase 2) usa esse histórico e pode vir depois.

Contexto completo: [docs/ideas/poemarket.md](docs/ideas/poemarket.md)

### Comportamento

1. A cada **5 minutos**, o coletor:
   - descobre a liga atual da season no poe.ninja (`/poe2/api/economy/leagues`);
   - busca a visão geral de moedas dessa liga (endpoint de exchange do poe.ninja);
   - para cada moeda, grava uma linha **só se o preço ou o volume mudou** em
     relação à última leitura gravada.
2. Cada linha guarda: liga, moeda, preço em chaos, preço em divine (quando
   houver), volume, **dia da season** e horário (UTC).
3. Quando a liga muda (nova season), o coletor passa a gravar a liga nova
   sozinho, sem precisar de intervenção.
4. Erros de rede ou da API são registrados num log, e o coletor tenta de novo no
   próximo ciclo. Nunca encerra por causa de uma falha isolada.
5. Inicia sozinho quando o Windows liga e é reiniciado se cair.
6. Um comando de consulta lista as moedas com **queda ≥ 20% em relação à média
   das últimas 6h**, ignorando baixo volume e preços acima de ~5 divine.

## Tech Stack

- **Node.js 26 LTS**: `fetch`, `node:sqlite` e `node:test` já vêm embutidos, então o projeto
  tem **zero dependências**.
- **SQLite** (arquivo local `data/poemarket.db`).
- **Agendador de Tarefas do Windows** para iniciar com o sistema.

## Commands

```
Coletar (loop contínuo):   npm start
Coletar uma vez (teste):   npm run collect-once
Ver quedas:                npm run drops
Testes:                    npm test
Instalar no Windows:       npm run install-task     (cria a tarefa agendada)
```

## Project Structure

```
src/
  collector.js   → loop: busca, compara e grava
  ninja.js       → chamadas ao poe.ninja (ligas e moedas)
  db.js          → abre o SQLite, cria tabelas, inserts e consultas
  drops.js       → consulta de quedas (≥20% vs média 6h)
test/
  *.test.js      → testes com node:test
scripts/
  install-task.ps1 → registra a tarefa no Agendador do Windows
data/            → poemarket.db (fora do git)
logs/            → collector.log (fora do git)
```

## Code Style

JavaScript puro com módulos ES, sem TypeScript, sem classes desnecessárias e
funções pequenas.

```js
// src/ninja.js
const BASE = 'https://poe.ninja/poe2/api/economy';

export async function fetchLeagues() {
  const res = await fetch(`${BASE}/leagues`, { headers: { 'User-Agent': 'PoeMarket/0.1' } });
  if (!res.ok) throw new Error(`leagues: HTTP ${res.status}`);
  return res.json();
}
```

- Nomes em inglês no código, documentação em português.
- Valores de configuração (intervalo, limite de 20%, janela de 6h, volume mínimo)
  ficam num único objeto no topo de `collector.js` e `drops.js`.

## Testing Strategy

- `node:test` + `node:assert`, sem framework externo.
- **Unitários:** cálculo de queda vs média 6h, regra "só grava se mudou",
  cálculo do dia da season e escolha da liga atual.
- **Fixture:** um JSON real do poe.ninja salvo em `test/fixtures/` para testar o
  parse sem depender da rede.
- **Teste manual:** `npm run collect-once` contra a API real.

## Boundaries

- **Always:** respeitar o poe.ninja (no máximo 1 ciclo a cada 5 min, User-Agent
  identificado); nunca perder dados já gravados; rodar `npm test` antes de commit.
- **Ask first:** adicionar qualquer dependência npm; mudar o formato das tabelas
  depois que houver dados reais; adicionar outra fonte (poe2scout).
- **Never:** automatizar ações dentro do jogo; apagar o banco ou o histórico;
  commitar `data/` ou `logs/`.

## Success Criteria

- [x] `npm run collect-once` grava as moedas da liga atual no SQLite. (05/12: roda
      sem erro nas 3 ligas; o loop usa a mesma função e já gravou ≈113 mil linhas.)
- [x] Rodando 24h seguidas sem cair, com leituras em todos os ciclos ou erros
      registrados no log. (01/12 23:13 → 05/12 03:11 UTC, maior buraco entre ciclos
      de 7 min; os 3 timeouts foram registrados e o loop seguiu.)
- [x] Numa segunda leitura sem mudança de preço, nenhuma linha nova é gravada.
      (05/12: dois `collect-once` seguidos, `saved=0` nas 3 ligas; ≈85% dos ciclos
      do log também gravam 0; testes em `collector.test.js` e `poe1.test.js`.)
- [x] Depois de reiniciar o PC, o coletor volta sozinho sem ação manual. (Reinício
      testado em 02/12, START às 03:45 UTC no log; a tarefa "PoeMarket Collector"
      continua registrada com gatilho no boot.)
- [x] Desligando a internet por 10 min, o coletor sobrevive e volta a gravar. (teste com o Wi-Fi desligado dispensado pelo usuário em 05/12; no log, 3 timeouts reais em 02–03/12 foram registrados e o ciclo seguinte gravou normal)
- [x] `npm run drops` lista as quedas ≥20% (ou informa que não há nenhuma).
      (05/12: 29 em Forbidden Rites, 18 em Runes of Aldur e 44 ≥10% em Covens.)
- [x] Medida e anotada a frequência real de atualização do poe.ninja (ver abaixo).
- [x] Testes unitários passando com `npm test`. (05/12: 30/30.)

## Frequência real do poe.ninja (medida em 05/12/2026)

Fonte: `logs/collector.log`, que registra todo ciclo, inclusive os com `saved=0`.
Período: PoE2 de 01/12 a 05/12 (≈76h, duas ligas) e PoE1 Covens de 02/12 a 05/12 (≈51h).

- **Uma atualização por hora** nos dois jogos: 1,03/h no PoE2 e 1,05/h no PoE1.
  O intervalo típico entre atualizações fica entre 57 e 64 min.
- **O minuto não é fixo.** Ele vai mudando aos poucos ao longo do dia e quase sempre
  cai entre :05 e :40 UTC.
- **Muitas vezes a atualização chega em duas partes, em 2 ciclos seguidos** (51 de 78
  no PoE2): alguns tipos atualizam alguns minutos antes dos outros.
- Só ≈15% dos ciclos gravam alguma coisa. Os outros 85% respondem igual ao anterior.

**Consequências:**
- Manter o ciclo de 5 min. Ele pega cada atualização no máximo 5 min depois que ela
  sai, e os ciclos que não mudam nada não gravam linha nenhuma. Um ciclo de hora em
  hora não serviria, porque o minuto da atualização não é fixo.
- A média de 6h usa só ≈6 leituras por item. Uma queda aparece no máximo ≈1h depois
  de acontecer no mercado.

## Out of Scope (Deferred)

- Overlay Electron + React: Fase 2, depois de 11/12.
- Registro de operações (compra e venda): vai junto com o overlay.
- Relatório de revisão da season: Fase 3.
- poe2scout como fonte reserva: só se o poe.ninja falhar.
- Itens não empilháveis: fora do objetivo.
- Gráficos: uma tabela no terminal basta por enquanto.

## Decisões (antes perguntas em aberto)

1. Node atualizado para 26 LTS (v26.14.0), com `node:sqlite` embutido e zero dependências.
2. Dia da season: usa a data de início da liga informada pelo poe.ninja; se não
   houver, usa o primeiro dia coletado. A nova liga conta a partir de 11/12/2026.
3. Volume mínimo: começa sem filtro; o número é definido após 1 semana de dados reais.
