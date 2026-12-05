# Implementation Plan: PoeMarket Coletor V1

Source spec: [SPEC.md](../SPEC.md)
Tarefas: [tasks/todo.md](todo.md)

## Overview

Um coletor Node.js 26 sem dependências que, a cada 5 minutos, lê os preços de
moedas do PoE2 no poe.ninja e grava as mudanças num SQLite local. Precisa estar
rodando sozinho, com início automático no Windows, antes de **11/12/2026**.

## Architecture Decisions

- **Zero dependências:** `fetch`, `node:sqlite` e `node:test` vêm embutidos no Node 26.
- **4 módulos pequenos:** `ninja.js` (rede), `db.js` (banco), `collector.js`
  (loop), `drops.js` (consulta). Nada além disso.
- **A API é o maior risco, por isso vem primeiro.** Os endpoints do poe.ninja
  foram encontrados por pesquisa e ainda não testados. A Tarefa 1 confirma o
  formato real antes de definir as tabelas.
- **Grava só mudanças:** compara com a última leitura salva de cada moeda.
- **Um processo, um loop com `setInterval`.** O agendador do Windows só
  inicia o processo e o reinicia se cair.

## Grafo de dependências

```
T1 API poe.ninja (fixture real)
  └── T2 collect-once (db + grava mudanças)
        ├── T3 loop contínuo + resiliência + log
        │     └── T6 início automático no Windows
        ├── T4 dia da season + troca de liga
        └── T5 comando drops
```

## Task List

### Fase 1: Fundação (01–02/12)
- [x] T1: Confirmar a API do poe.ninja e salvar a fixture
- [x] T2: `collect-once` grava as moedas no SQLite

### Checkpoint A
- [x] `npm test` passa; `npm run collect-once` grava dados reais

### Fase 2: Rodar sem parar (02–04/12)
- [x] T3: Loop contínuo, tolerante a falhas, com log
- [x] T4: Dia da season e troca automática de liga

### Checkpoint B: começa a coleta real na season atual
- [x] Coletor rodando 24h; frequência de atualização medida e anotada

### Fase 3: Uso e robustez (04–08/12)
- [x] T5: Comando `npm run drops`
- [x] T6: Início automático com o Windows

### Checkpoint final (até 10/12)
- [x] Todos os Success Criteria da SPEC atendidos
- [x] Teste de reinício do PC e de queda de internet feitos (queda de internet: dispensado pelo usuário, ver todo.md T3)

## Risks and Mitigations

| Risco | Impacto | Mitigação |
|---|---|---|
| Endpoint do poe.ninja diferente do pesquisado | Alto | T1 testa antes de tudo; há um endpoint alternativo conhecido |
| poe.ninja bloquear o coletor | Alto | 1 chamada a cada 5 min, User-Agent identificado; poe2scout como plano B (pedir antes) |
| Liga nova com nome inesperado no dia 11 | Alto | T4 testa com fixture; acompanhar manualmente no dia 11 |
| Atualização do Windows reinicia o PC | Médio | T6, com tarefa agendada no logon e reinício automático em falha |
| `node:sqlite` ainda experimental | Baixo | Isolado em `db.js`; troca fácil por `better-sqlite3` |

## Open Questions

- Nenhuma bloqueante. O volume mínimo será definido após 1 semana de dados.
