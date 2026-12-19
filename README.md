# PoeMarket

Coletor de preços e overlay de trade de moedas para **Path of Exile 1 e 2**.

Ele coleta preços do **poe.ninja** a cada 5 minutos e o resumo por hora do
**Currency Exchange da GGG**. Com esses dados, um overlay por cima do jogo
mostra:

- itens em queda de preço;
- flips entre moedas;
- giros no mesmo par.

O overlay também lê o livro de ordens direto da tela com **F2**.

## Requisitos

- **Windows 10 ou 11.** O F2 usa o OCR do próprio Windows, sem nada para
  instalar.
- **Node.js 26 ou mais novo**, por causa do `node:sqlite` embutido.
- O jogo em **janela sem bordas** (*windowed fullscreen*). Em tela cheia
  exclusiva, nenhum overlay aparece por cima.

## Instalação

```bash
npm install
```

Esse comando instala o Electron, a única dependência. O banco fica em
`data/poemarket.db`, criado na primeira coleta.

## Como rodar

O projeto tem duas partes independentes: o **coletor**, que grava os preços, e
o **overlay**, que lê o banco e mostra os resultados. O overlay só tem dados
para mostrar se o coletor estiver rodando ou já tiver rodado.

### 1. Coletor

| Comando | O que faz |
|---|---|
| `npm start` | Coleta em loop, a cada 5 minutos, até ser fechado. |
| `npm run collect-once` | Faz uma coleta só e sai. |
| `npm run install-task` | Registra o coletor no Agendador de Tarefas do Windows: inicia com o Windows, sem janela, e volta sozinho se cair. Pede permissão de administrador. |
| `npm run cx-backfill -- 7` | Preenche as horas passadas do Currency Exchange da GGG (aqui, 7 dias). Útil na primeira vez, para a aba Mercados já ter histórico. |

Cada coleta cobre:

- **todas as ligas de temporada** (softcore) dos dois jogos;
- os tipos de item listados em [src/collector.js](src/collector.js);
- o resumo por hora do Currency Exchange da GGG;
- os nomes dos itens em português.

Os logs ficam em `logs/`.

### 2. Overlay

```bash
npm run overlay
```

O overlay abre **escondido**. Use **Ctrl+Shift+M** para mostrar ou esconder,
mesmo com o jogo em foco.

- Por padrão, ele **aparece em prints** e gravações.
- `npm run overlay:private` o deixa fora de todas as capturas de tela.
- O botão **⟳** na barra de título reinicia o app e carrega código novo sem
  precisar fechar à mão.

**Atalhos**

| Tecla | Ação |
|---|---|
| `Ctrl+Shift+M` | Mostra ou esconde o overlay. |
| `F2` (ou `Alt+F6`) | Lê o livro de ordens do Currency Exchange aberto no jogo. |
| Números, `.`, `⌫` | Digitam no campo selecionado, depois de clicar nele. O overlay nunca tira o foco do jogo. |
| `Tab` / `Enter` | `Tab` vai para o próximo campo. `Enter` termina a digitação. |

## As abas do overlay

### Oportunidades

Itens cujo preço caiu **20% ou mais** em relação à média das últimas 6 horas,
custando até 5 div e com volume de pelo menos 1 div. No PoE1, o corte é 10%.
A lista atualiza a cada minuto. O mesmo filtro roda no terminal com
`npm run drops`.

### Flip

Calculadora de um flip: comprar um item numa moeda e vender em outra (por
exemplo, comprar em chaos e vender em ex ou div).

- **Pago:** quanto você paga e quantas unidades recebe.
- **Meta %:** o lucro que você quer na volta inteira (compra, venda e
  conversão de volta). O padrão é 10%, e o valor fica salvo.
- **Entrego:** o preço de venda que atinge a meta, já em ex ou div.
- **Volta:** a conversão da venda de volta para a moeda da compra, pela
  cotação do poe.ninja.
- **Campos em itálico azul** são calculados. Digitar num deles faz o app usar o
  seu valor, e a tecla **C** devolve o campo ao cálculo.
- **Qtd:** o tamanho do lote, compartilhado com a aba Mercados. Mostra o total
  do lote embaixo do resultado.
- **F2** preenche o Pago com o topo das ordens do livro. A moeda de venda vem
  do melhor mercado do item na aba Mercados.
- **Registrar este flip** guarda a operação no histórico.

### Mercados

Os flips que se repetem nos dados da GGG: o mesmo item mais barato numa moeda
do que em outra. Os mercados são ordenados por **lucro por hora**.

- **Moedas:** as moedas em que você negocia (c, ex, div). Mercados em outras
  moedas ficam de fora.
- **Tenho:** quanto você tem agora de c, ex e div.
  - Cada mercado só usa o que você tem da moeda em que ele compra, e a ordem
    sugerida nunca custa mais que isso.
  - Os mercados que não cabem somem da lista.
  - Tudo vazio desliga o filtro.
- **Qtd:** o tamanho do lote. Vazio, cada ciclo usa o que o seu capital e o
  mercado permitem.
- **Ciclo:** quanto tempo leva uma volta completa: 15 min, 30 min, 1h, 1h30
  ou 3h.
- **Volta:** converter de volta com **ordem** (preço médio, uma etapa a mais)
  ou pegando o **livro** (instantâneo, mas paga a diferença do par).
- Cada linha traz as **ordens prontas para digitar no jogo**, em números
  inteiros, com o arredondamento contra você. Um clique abre o mercado no Flip.
- Um livro lido com F2 reprecifica o mercado por 1 hora. Essas linhas aparecem
  com 📷.

### Giro

Comprar barato e vender caro **no mesmo par** de moedas baratas (Alchemy,
Whetstone, Vaal…) ou entre as básicas (chaos, ex, div). O objetivo é um ganho
pequeno e fixo por volta.

1. **Alvo:** o ganho por volta, em c ou ex. O padrão é 5 ex no PoE2 e 1 c no
   PoE1.
2. **Lista de pares:** preço médio, quanto o preço oscilou e volume por hora
   nas últimas 24h. Os pares com mais volume vêm primeiro. A lista **não
   mostra margem**, porque os dados da GGG não trazem a diferença real entre
   compra e venda. Os botões **Base** (Todas, c, ex, div) acima da lista
   mostram só os pares da moeda com que você está girando. A escolha fica
   guardada e não afeta o F2, que reconhece pares de qualquer base.
3. **F2 com a aba Giro aberta:** lê o livro do par. A compra vem do topo das
   ordens de compra e a venda do topo das ofertas.
4. **Resultado:** o menor lote em números inteiros que bate o alvo. Por
   exemplo, *"Compre 35 Orb of Alchemy por 49 ex → venda 35 por 54 ex = +5
   ex"*.

## Leitura do livro com F2

O F2 lê o livro de ordens direto da tela, sem precisar copiar nada.

1. No jogo, abra o Currency Exchange com o par escolhido.
2. Aperte **F2**.
3. O app tira uma captura da tela, acha o painel e lê com o OCR do Windows os
   **nomes dos dois itens** e as **6 primeiras linhas** das tabelas *Trocas
   disponíveis* e *Trocas concorrentes*.

Leituras com problema são descartadas ou marcadas:

- **Linhas suspeitas:** fora de ordem, longe do *market ratio* ou cruzando o
  outro lado do livro.
- **Lista atrasada:** se a lista parece ainda ser do item anterior, o app avisa
  e oferece um botão para usar a leitura mesmo assim.

Os nomes são reconhecidos em português e em inglês:

- aceita acentos perdidos;
- aceita até 2 letras erradas;
- aceita uma palavra a mais vinda do ícone do item;
- reconhece o nível das gemas ("Gema Espiritual Bruta (Nível 14)").

As leituras ficam salvas na tabela `book_reads`.

## Testes

```bash
npm test
```

São 132 testes com `node --test`, sem dependências. Eles cobrem a coleta, as
quedas, o cálculo do Flip, os Mercados, o Giro e a leitura do livro. Para o F2,
os testes usam saídas reais do OCR, guardadas em `test/fixtures`.

## Estrutura

```
src/
  collector.js   coleta do poe.ninja e da GGG (loop ou uma vez)
  ninja.js       API do poe.ninja
  ggg.js         resumo por hora do Currency Exchange da GGG
  names.js       nomes dos itens (inglês e português)
  db.js          banco SQLite (node:sqlite)
  drops.js       quedas de preço (aba Oportunidades)
  flip.js        cálculo do Flip (meta, venda, volta)
  flips.js       histórico de flips registrados
  candidates.js  mercados candidatos (aba Mercados)
  giro.js        pares e ordens do Giro
  book.js        leitura do livro: painel, tabelas, nomes
  ocr.ps1        OCR do Windows (Windows.Media.Ocr)
overlay/
  main.js        processo principal do Electron: janela, atalhos, F2, consultas ao banco
  preload.cjs    ponte entre a página e o processo principal
  index.html, renderer.js, style.css   a interface
scripts/         install-task, cx-backfill, probe-types
test/            testes e fixtures do OCR
data/            banco SQLite (não versionado)
logs/            logs do coletor
```

## Variáveis de ambiente

| Variável | Efeito |
|---|---|
| `POEMARKET_DB` | Caminho de outro banco para o overlay usar. |
| `POEMARKET_CAPTURE=0` | Deixa o overlay fora das capturas (é o que `overlay:private` faz). |
| `POEMARKET_SCREEN` | Caminho de uma captura salva: o F2 lê esse arquivo em vez da tela (para testes). |

## Nova temporada

No começo de cada liga, rode este comando para descobrir quais tipos de item do
poe.ninja têm dados:

```bash
npm run probe-types -- poe2 "Nome da Liga"
```

Depois, ajuste a lista de tipos em [src/collector.js](src/collector.js).

## Documentação

- [SPEC.md](SPEC.md): coletor.
- [SPEC-overlay.md](SPEC-overlay.md): overlay.
- [SPEC-flips.md](SPEC-flips.md): Flip, Mercados e leitura com F2.
- [SPEC-poe1.md](SPEC-poe1.md): suporte ao PoE1.
- [docs/superpowers/specs/2026-12-17-giro-design.md](docs/superpowers/specs/2026-12-17-giro-design.md): Giro.
- [docs/ideas/poemarket.md](docs/ideas/poemarket.md): a ideia original.
