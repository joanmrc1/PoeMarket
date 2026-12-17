# Aba "Giro": comprar barato e vender caro no mesmo par de moedas

Data: 17/12/2026 · Status: aguardando aprovação

## Intenção

Uma aba nova no overlay, separada do Flip e dos Mercados, para giros curtos no **mesmo par**:
ordem de compra de uma moeda barata (ou de uma moeda básica) abaixo do preço, ordem de venda acima,
e repetir. O ganho por volta é pequeno e em valor fixo (1 c, 5–10 ex), não em %. O objetivo é
pouco capital parado, ordens que executam rápido e lucro pequeno, mas repetido.

- **Objetivos:** achar os pares bons para isso; dizer exatamente quais duas ordens digitar no jogo
  (números inteiros) para ganhar o alvo; usar o livro lido com F2 como fonte do preço de agora.
- **Fora do escopo:** rodar entre três moedas (ex → Alchemy → chaos → ex); itens que não são moeda;
  registrar giros no histórico do Flip (pode vir depois).
- **Seria um fracasso se:** a tela mostrasse uma margem que não existe no livro de verdade, levando a
  ordens que não executam ou que dão prejuízo.

## O que os dados da GGG permitem (achado de 17/12)

Os resumos por hora da GGG (`cx_markets`) trazem o volume, a **menor e a maior razão** da hora e o
estoque nessas pontas. As pontas são grosseiras: as razões do jogo são inteiros pequenos, então
Orb of Alchemy ↔ ex aparece como "1:2" e "1:1" em todas as horas (100% de distância), enquanto a
média da hora fica entre 1,32 e 1,68 ex. Vaal ↔ chaos, Whetstone ↔ ex e Wisdom ↔ ex têm o mesmo
padrão. **Essa distância não é a diferença entre comprar e vender no livro**, e não pode ser
mostrada como margem.

Por isso:
- **A lista** usa os dados da GGG só para **escolher pares**: volume por hora e quanto a média da
  hora oscila nas últimas 24h (do 1º ao 3º quartil das médias horárias). Muito volume com oscilação
  é um bom candidato; a lista não promete margem.
- **A margem real vem do F2:** o livro lido mostra o topo das ordens de compra (Concorrentes) e o
  topo das ofertas (Disponíveis) do par agora. Essa diferença é o que o giro captura.

## Abordagens consideradas

1. **Diferença pelas pontas da GGG (menor e maior razão da hora).** Descartada: as pontas são
   inteiros grosseiros e mostram 100% onde não há.
2. **Lista pela GGG para escolher pares + preços do F2 para as ordens.** **Escolhida.** Usa dados
   reais onde existem: volume e oscilação da GGG, diferença do livro de agora.
3. **Só calculadora, sem lista.** Mais simples, mas você teria que descobrir sozinho os pares com
   volume. Fica como parte da 2.

## Como fica a tela

```
Giro                                        alvo [ 5 ] [c|ex]
┌ Pares (24h) ──────────────────────────────────────────────┐
│ Moeda        Base  Média       Oscila 24h    Vol/h        │
│ Alchemy      ex    1.45 ex     1.32–1.60     34 mil       │
│ Whetstone    ex    1.50 ex     1.27–1.62     32 mil       │
│ Vaal         c     0.27 c      0.23–0.31     8 mil        │
│ chaos        div   …                                      │
└───────────────────────────────────────────────────────────┘
Alchemy ↔ ex · livro lido 14:16 (F2)
 Compra (topo das ordens): 1 : 1.40      Venda (topo das ofertas): 1 : 1.55   (+10.7%)
 Ordens para +5 ex:
   compre 34 Alchemy por 48 ex   →   venda 34 Alchemy por 53 ex     = +5 ex
 [compra] [venda] [qtd]   ← editáveis, como no Flip
```

- **Pares:** um lado é chaos, ex ou div; o outro é uma moeda (`Currency/*`) que vale até 1 chaos por
  unidade, mais os pares entre as moedas básicas (chaos↔ex, chaos↔div, ex↔div). Num par de básicas
  a mais cara é o item, cotada na mais barata (Divine em chaos): as ordens são inteiras, e cotado em
  div o menor ganho possível seria 1 div. (Revisão final, 17/12.) Ordenados por
  volume por hora. Os pares seguem o seletor "Moedas" da aba Mercados.
- **Clicar num par** abre a calculadora sem preços, com a média de 24h só como referência ao lado
  do nome: as médias da GGG não são a diferença do livro, e uma ordem feita com elas mostraria uma
  margem que não existe. O F2 do livro desse par preenche compra e venda. O F2 só vai para o Giro
  com a aba Giro aberta (nas outras abas a leitura é do Flip: as moedas mais trocadas estão nas duas
  listas), e uma leitura que o app marca como não confiável não troca os preços. (Revisão final, 17/12.)
- **Calculadora:** entrada = preço de compra, preço de venda (base por unidade) e o **alvo** (valor
  + moeda, guardado entre sessões, padrão 5 ex no PoE2 e 1 c no PoE1). Saída = o **menor lote** com
  números inteiros nos dois lados cujo lucro (venda − compra) alcança o alvo, já arredondado contra
  você (compra para cima, venda para baixo). Mostra também o lucro em % e o capital preso. Sem
  diferença positiva, diz que o par não dá giro agora.
- **Compra e venda** podem ser editadas à mão (como no Flip), e o mesmo teclado na tela e pelo
  teclado real funciona.

## Decisões do builder (minhas, para conferir)

- Os cálculos ficam em um módulo puro novo (`src/giro.js`) com testes, no padrão de `src/flip.js`;
  o main expõe um IPC `giro` e outro `giro-pairs`, como os do Flip e dos Mercados.
- "Vale até 1 chaos" usa a cotação da última hora (`hourRates`).
- Lote mínimo: procura N de 1 até um teto (o volume de uma hora do par) e para no primeiro que
  bate o alvo com os arredondamentos.
- Alvo pode ser em chaos ou ex; a conta converte pela cotação quando a base do par é outra.
