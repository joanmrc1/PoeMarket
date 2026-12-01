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

- [ ] `npm run collect-once` grava as moedas da liga atual no SQLite.
- [ ] Rodando 24h seguidas sem cair, com leituras em todos os ciclos ou erros
      registrados no log.
- [ ] Numa segunda leitura sem mudança de preço, nenhuma linha nova é gravada.
- [ ] Depois de reiniciar o PC, o coletor volta sozinho sem ação manual.
- [ ] Desligando a internet por 10 min, o coletor sobrevive e volta a gravar.
- [ ] `npm run drops` lista as quedas ≥20% (ou informa que não há nenhuma).
- [ ] Medida e anotada a frequência real de atualização do poe.ninja.
- [ ] Testes unitários passando com `npm test`.

## Out of Scope (Deferred)

- Overlay Electron + React: Fase 2, depois de 11/12.
- Registro de operações (compra e venda): vai junto com o overlay.
- Relatório de revisão da season: Fase 3.
- poe2scout como fonte reserva: só se o poe.ninja falhar.
- Itens não empilháveis: fora do objetivo.
- Gráficos: uma tabela no terminal basta por enquanto.

## Open Questions

1. **Atualizar o Node de 20 para 24 LTS?** Seu PC tem Node 20.10, que não traz
   SQLite embutido. Com o 24, o projeto fica sem dependências. A alternativa é
   ficar no 20 e usar o pacote `better-sqlite3`.
2. **"Dia da season":** contar a partir de 11/12 para a nova liga. Para a liga
   atual, usar a data de início que o poe.ninja informar ou o primeiro dia
   coletado?
3. **Volume mínimo:** qual número? Proposta: começar sem filtro, olhar os dados
   reais na primeira semana e então definir.
