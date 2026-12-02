# Spec: PoeMarket Overlay — V1

Status: approved (02/12/2026): HTML puro, Ctrl+Shift+M, overlay recebe cliques quando visível

## Objective

Mostrar, **por cima do PoE2 e sem sair do jogo**, as oportunidades que o coletor
já encontra (`npm run drops`) e registrar as compras e vendas do usuário, para
ver o lucro real. É a Fase 2 de [docs/ideas/poemarket.md](docs/ideas/poemarket.md).

- **Usuário:** só o dono do projeto, jogando PoE2 em modo **janela sem bordas**
  (*windowed fullscreen*). Em tela cheia exclusiva, nenhum overlay aparece.
- **Prazo:** sem prazo rígido. O coletor ([SPEC.md](SPEC.md)) é que precisa estar
  pronto em 11/12, e já está.

### Comportamento

1. `npm run overlay` abre o app, que fica **escondido** até o atalho.
2. **`Ctrl+Shift+M`** mostra e esconde o overlay, inclusive com o jogo em foco.
3. O overlay é uma janela **sem bordas, semitransparente, sempre por cima do
   jogo**, com duas abas:
   - **Oportunidades:** a mesma lista do `npm run drops` (queda ≥20% vs média 6h,
     até 5 div, volume ≥1 div), com seletor de liga e o horário da última
     coleta. Atualiza sozinha a cada 1 minuto.
   - **Operações:** formulário para registrar **compra** ou **venda** (item,
     quantidade, preço unitário em chaos ou divine) e uma tabela de lucro por item.
4. Um clique num item da aba Oportunidades preenche o formulário de compra com
   aquele item e o preço atual.
5. **Lucro por item:** lucro realizado = vendas − (custo médio de compra ×
   quantidade vendida). Também mostra o estoque restante e o custo médio.
6. O overlay **só lê** a tabela `prices`. Ele grava só na tabela nova `trades`.
   O coletor continua rodando separado, pela tarefa agendada.

## Tech Stack

- **Electron 45** (Node 24 embutido, com `node:sqlite`): **única dependência nova**.
- **HTML + CSS + JavaScript puro** na interface, sem React e sem Vite (ver
  Open Questions).
- Reaproveita `src/db.js` e `src/drops.js` do coletor.

## Commands

```
Abrir o overlay:   npm run overlay
Testes:            npm test
```

## Project Structure

```
overlay/
  main.js       → processo principal: janela, atalho global, acesso ao banco
  preload.js    → ponte segura entre a interface e o main (contextBridge)
  index.html    → interface: abas, tabelas, formulário
  renderer.js   → lógica da interface
  style.css
src/
  trades.js     → gravar operação e calcular lucro (testável sem Electron)
test/
  trades.test.js
```

## Code Style

O mesmo do coletor: módulos ES, funções pequenas, nomes no código em inglês e
textos da interface em português.

- A interface **não acessa** o banco nem o Node diretamente. Pede tudo ao
  processo principal via `preload.js` (`contextIsolation: true`, `nodeIntegration: false`).

## Testing Strategy

- `node:test` para `src/trades.js`: custo médio, lucro realizado, estoque e
  vendas maiores que o estoque.
- O cálculo de quedas já é testado ([test/drops.test.js](test/drops.test.js)).
- **Teste manual:** com o PoE2 aberto em janela sem bordas, o atalho mostra e
  esconde o overlay, a lista bate com `npm run drops` e uma compra mais uma
  venda registradas mostram o lucro correto.

## Boundaries

- **Always:** o overlay só lê `prices`; operações em transação; `npm test` antes de commit.
- **Ask first:** qualquer dependência além do Electron; mudar a tabela `prices`.
- **Never:** ler a memória do jogo, simular cliques ou teclas no jogo, ou automatizar
  trocas (regras da GGG); apagar operações sem confirmação do usuário.

## Success Criteria

- [x] `Ctrl+Shift+M` mostra e esconde o overlay por cima do PoE2 em janela sem bordas.
- [x] A aba Oportunidades mostra a mesma lista que `npm run drops` para a liga escolhida.
- [x] A lista se atualiza sozinha e mostra o horário da última coleta.
- [x] Clicar num item preenche o formulário de compra.
- [x] Comprar 10 por 2c e vender 10 por 3c mostra um lucro de 10c para o item.
- [x] As operações continuam salvas depois de fechar e reabrir o overlay.
- [x] Testes de `trades.js` passando.

## Out of Scope (Deferred)

- Gráficos de histórico: a tabela basta na V1.
- Iniciar o overlay com o Windows: por enquanto, abrir com `npm run overlay`.
- Ler o preço do item sob o mouse no jogo (como os overlays de trade fazem): é mais
  complexo e não é o objetivo.
- Relatório da season: Fase 3.
- PoE1.

## Open Questions

1. **React ou HTML puro?** A interface é pequena (2 abas, 2 tabelas, 1 formulário).
   Em HTML puro, ela não tem etapa de build nem dependências além do Electron.
   React + Vite facilitaria se a interface crescer, por exemplo com gráficos.
   **Proposta: HTML puro agora e React só se fizer falta.**
2. **Atalho:** `Ctrl+Shift+M` conflita com algo que você usa no jogo?
3. **Clique através:** o overlay deve deixar o clique passar para o jogo (só leitura)
   ou receber cliques (necessário para o formulário)? **Proposta: receber
   cliques enquanto visível. Como ele fica escondido na maior parte do tempo,
   não atrapalha o jogo.**
