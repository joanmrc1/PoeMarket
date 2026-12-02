# Implementation Plan: PoeMarket Overlay V1

Source spec: [SPEC-overlay.md](../SPEC-overlay.md)
(O plano do coletor fica em [plan.md](plan.md) e [todo.md](todo.md).)

## Overview

Um app Electron com interface em HTML puro, escondido até `Ctrl+Shift+M`, que
mostra as quedas do coletor e registra compras e vendas com o lucro por item.

## Architecture Decisions

- **Electron é a única dependência.** O Node 24 embutido tem `node:sqlite`, então
  o processo principal reaproveita `src/db.js` e `src/drops.js`.
- **A interface não toca no banco.** Ela pede os dados ao processo principal por
  `preload.js` (`contextBridge` + `ipcRenderer.invoke`).
- **O cálculo de lucro fica em `src/trades.js`**, fora do Electron, para ser testável
  com `node:test`.
- **O maior risco vem primeiro (O1):** o overlay aparecer por cima do PoE2 e o atalho
  funcionar com o jogo em foco.

## Grafo de dependências

```
O1 janela + atalho (por cima do jogo)
  └── O2 aba Oportunidades
O3 trades.js (tabela + lucro, com testes)
  └── O4 aba Operações  ← também usa O2 (clicar preenche a compra)
```

## Tarefas

### O1: Janela e atalho por cima do jogo — S
**Aceite:**
- [x] `npm run overlay` abre o app escondido; `Ctrl+Shift+M` mostra e esconde
- [x] Sem bordas, semitransparente, sempre por cima do PoE2 em janela sem bordas
**Verificação:** teste manual com o PoE2 aberto
**Arquivos:** `package.json`, `overlay/main.js`, `overlay/index.html`, `overlay/style.css`
**Nota (02/12):** a janela é `focusable: false` e aparece com `showInactive()`; com foco, o PoE2 minimizava. Consequência para a O4: a janela não recebe digitação, então o formulário precisa de outra solução.

### O2: Aba Oportunidades — M
**Aceite:**
- [ ] Mesma lista do `npm run drops` para a liga escolhida (seletor de liga)
- [ ] Atualiza a cada 1 min e mostra o horário da última coleta
**Verificação:** comparar com `npm run drops`
**Arquivos:** `overlay/main.js`, `overlay/preload.js`, `overlay/renderer.js`, `overlay/index.html`
**Depende de:** O1

### Checkpoint 1
- [ ] Overlay útil só para leitura, testado por cima do jogo; revisar com o usuário

### O3: `src/trades.js`: operações e lucro — S
**Aceite:**
- [ ] Tabela `trades` criada sem tocar em `prices`
- [ ] Custo médio, lucro realizado e estoque por item (comprar 10×2c e vender 10×3c = +10c)
- [ ] Venda maior que o estoque é recusada
**Verificação:** `npm test`
**Arquivos:** `src/trades.js`, `src/db.js`, `test/trades.test.js`

### O4: Aba Operações — M
**Aceite:**
- [ ] Formulário compra/venda (item, quantidade, preço em chaos ou divine)
- [ ] Tabela de lucro, estoque e custo médio por item
- [ ] Clicar numa oportunidade preenche a compra
- [ ] Operações continuam salvas após reabrir
**Verificação:** teste manual + `npm test`
**Arquivos:** `overlay/main.js`, `overlay/preload.js`, `overlay/renderer.js`, `overlay/index.html`
**Depende de:** O2, O3

### Checkpoint final
- [ ] Todos os Success Criteria da SPEC-overlay atendidos

## Risks and Mitigations

| Risco | Impacto | Mitigação |
|---|---|---|
| Overlay não aparece por cima do jogo | Alto | O1 primeiro; nível `screen-saver` do `alwaysOnTop`; PoE2 em janela sem bordas |
| Atalho não funciona com o jogo em foco | Alto | `globalShortcut` do Electron, testado em O1; trocar a tecla se conflitar |
| Coletor e overlay acessando o banco juntos | Médio | O banco já usa WAL (leitura simultânea); o overlay só lê `prices` |
| Download do Electron (~100 MB) | Baixo | Uma vez só, em `node_modules/` (fora do git) |
