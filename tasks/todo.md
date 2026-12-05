# Tarefas: PoeMarket Coletor V1

Plano: [plan.md](plan.md) · Spec: [../SPEC.md](../SPEC.md)

## Task 1: Confirmar a API do poe.ninja e salvar a fixture

**Descrição:** Chamar o endpoint de ligas e o de moedas do PoE2 no poe.ninja,
descobrir qual endpoint funciona e quais campos vêm (nome, preço, volume, data
de início da liga). Salvar uma resposta real como fixture de teste.

**Aceite:**
- [x] `fetchLeagues()` e `fetchCurrencies(league)` retornam dados reais
- [x] Resposta real salva em `test/fixtures/` (ligas + moedas)
- [x] Campos usados (preço chaos/divine, volume, início da liga) anotados no topo de `ninja.js`

**Verificação:**
- [x] `node -e` chamando as duas funções imprime dados da liga atual

**Dependências:** nenhuma
**Arquivos:** `package.json`, `src/ninja.js`, `test/fixtures/*.json`
**Tamanho:** S

## Task 2: `collect-once` grava as moedas no SQLite

**Descrição:** Criar o banco (`data/poemarket.db`), a tabela de preços e uma
coleta única que grava cada moeda **só se mudou** desde a última leitura.

**Aceite:**
- [x] `npm run collect-once` cria o banco e grava as moedas da liga atual
- [x] Rodar duas vezes sem mudança de preço não grava linhas novas
- [x] Teste da regra "só grava se mudou" usando a fixture

**Verificação:**
- [x] `npm test` passa
- [x] Rodar `collect-once` 2x e contar as linhas no banco

**Dependências:** T1
**Arquivos:** `src/db.js`, `src/collector.js`, `test/collector.test.js`, `package.json`
**Tamanho:** M

## Checkpoint A
- [x] `npm test` passa
- [x] Dados reais no banco
- [x] Revisar com o usuário antes de seguir

## Task 3: Loop contínuo, tolerante a falhas, com log

**Descrição:** `npm start` roda a coleta a cada 5 min. Erros de rede ou da API
vão para `logs/collector.log`, e o loop continua.

**Aceite:**
- [x] Coleta a cada 5 min sem encerrar o processo
- [x] Com a internet desligada, registra o erro e volta a gravar quando ela volta (teste com o Wi-Fi desligado dispensado pelo usuário em 05/12; no log, 3 timeouts reais em 02–03/12 foram registrados e o ciclo seguinte gravou normal)
- [x] O log registra cada ciclo (OK/erro, quantas linhas gravadas)

**Verificação:**
- [x] Rodar 30 min, desligar o Wi-Fi por 10 min, conferir o log e o banco (dispensado, ver acima)

**Dependências:** T2
**Arquivos:** `src/collector.js`, `package.json`
**Tamanho:** S

## Task 4: Dia da season e troca automática de liga

**Descrição:** Cada leitura grava o "dia da season" (pela data de início da
liga no poe.ninja ou, sem ela, pelo primeiro dia coletado). O coletor escolhe
a liga atual da season a cada ciclo, então troca sozinho no dia 11/12.

**Aceite:**
- [x] Coluna `season_day` preenchida corretamente
- [x] Escolha da liga ignora Standard/Hardcore e pega a liga de trade atual
- [x] Testes: cálculo do dia e escolha da liga, com a fixture e uma fixture simulando a liga nova

**Verificação:**
- [x] `npm test` passa

**Dependências:** T2
**Arquivos:** `src/collector.js`, `src/db.js`, `test/season.test.js`, `test/fixtures/`
**Tamanho:** M

## Checkpoint B: começa a coleta real
- [x] Coletor rodando 24h na season atual
- [x] Frequência real de atualização do poe.ninja medida e anotada na SPEC (≈1x por hora)

## Task 5: Comando `npm run drops`

**Descrição:** Lista as moedas da liga atual com queda ≥20% em relação à média
das últimas 6h, com preço até ~5 divine, em tabela no terminal.

**Aceite:**
- [x] Mostra moeda, preço atual, média 6h e % de queda, ordenado pela maior queda
- [x] Sem quedas, mostra "nenhuma queda ≥20%"
- [x] Teste do cálculo com dados sintéticos

**Verificação:**
- [x] `npm test` passa; `npm run drops` roda com os dados reais

**Dependências:** T2 (dados reais de T3 deixam o teste manual útil)
**Arquivos:** `src/drops.js`, `src/db.js`, `test/drops.test.js`, `package.json`
**Tamanho:** S

## Task 6: Início automático com o Windows

**Descrição:** Script PowerShell que registra uma tarefa no Agendador do
Windows para rodar `npm start` no logon e reiniciar se o processo cair.

**Aceite:**
- [x] `npm run install-task` cria a tarefa
- [x] Depois de reiniciar o PC, o coletor volta sozinho
- [x] Se o processo for encerrado à força, ele reinicia em até 5 min

**Verificação:**
- [x] Reiniciar o PC e conferir no log o novo ciclo

**Dependências:** T3
**Arquivos:** `scripts/install-task.ps1`, `package.json`
**Tamanho:** S

## Checkpoint final (até 10/12)
- [x] Todos os Success Criteria da SPEC atendidos
- [x] Coletor pronto para a nova liga no dia 11/12 (05/12: a lista de ligas é lida a
      cada ciclo; teste com o nome real "Conquerors of Wraeclast"; o log mostra os tipos
      vazios, porque um tipo desconhecido responde 200 sem linhas)

## Dia 11/12: PoE2 1.0, liga "Conquerors of Wraeclast"

A liga sai algumas horas depois do fim da atual (≈13h PT = 18h de Brasília).
- [ ] O log mostra `LEAGUES poe2: Conquerors of Wraeclast` e linhas `OK [poe2:Conquerors of Wraeclast] saved=N`
- [ ] Algumas horas depois, `grep "Conquerors" logs/collector.log | grep empty` não mostra
      tipos vazios (nas primeiras horas é normal vir vazio, porque ainda não há trocas)
- [ ] Comparar o menu do poe.ninja (economia da liga nova) com `CONFIG.types.poe2` e rodar
      `npm run probe-types -- poe2 "Conquerors of Wraeclast" <TiposNovos...>`
- [ ] Se aparecer tipo novo ou renomeado: corrigir `CONFIG.types.poe2` e reiniciar a tarefa
      "PoeMarket Collector"
- [ ] No overlay, clicar na liga nova (ele lembra a última liga escolhida)
