const REFRESH_MS = 60_000;
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
let game = localStorage.getItem('game') ?? 'poe2';
let league = localStorage.getItem(`league:${game}`);
// Small amounts read better in chaos, or in exalts when chaos is off (Mercados, from the latest GGG hour).
let small = { unit: 'c', perDiv: null };

// Below 1 divine, the small unit (when we know its rate).
function price(div, perDiv = small.perDiv, unit = small.unit) {
  if (Math.abs(div) < 1 && perDiv) return `${+(div * perDiv).toPrecision(3)}${unit}`;
  return `${+div.toPrecision(3)} div`;
}
const signed = div => (div > 0 ? '+' : '') + price(div);
const hhmm = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const minutesAgo = iso => Math.round((Date.now() - Date.parse(iso)) / 60_000);

function el(tag, props = {}, children = []) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function table(headers, rows) {
  const t = el('table');
  t.createTHead().append(el('tr', {}, headers.map(h => el('th', { textContent: h }))));
  const body = t.createTBody();
  for (const { cells, onclick, title } of rows) {
    const tr = body.insertRow();
    Object.assign(tr, { onclick, title: title ?? '' });
    if (onclick) tr.className = 'clickable';
    for (const [text, cls] of cells) Object.assign(tr.insertCell(), { textContent: text, className: cls });
  }
  return t;
}

// ---- Leagues and tabs ----

function renderLeagues(list) {
  if (!list.includes(league)) league = list[0] ?? null;
  $('#leagues').replaceChildren(...list.map(name => el('button', {
    textContent: name,
    className: 'chip' + (name === league ? ' active' : ''),
    onclick: () => { league = name; localStorage.setItem(`league:${game}`, name); refresh(); },
  })));
}

// ---- Game: detected when the overlay opens, can be switched by hand ----

let detected = null;

function renderGames() {
  for (const b of $$('#games button')) {
    b.classList.toggle('active', b.dataset.v === game);
    b.textContent = (b.dataset.v === detected ? '● ' : '') + b.dataset.v.replace('poe', 'PoE');
  }
}

function setGame(g) {
  if (g === game) return renderGames();
  game = g;
  localStorage.setItem('game', g);
  league = localStorage.getItem(`league:${g}`);
  resetFlip(); // each game trades in its own currencies
  renderGames();
  refresh();
}

for (const b of $$('#games button')) b.onclick = () => setGame(b.dataset.v);
window.poe.onGameDetected(g => { detected = g; if (g) setGame(g); else renderGames(); });

function showTab(name) {
  for (const t of $$('.tab')) t.classList.toggle('active', t.dataset.tab === name);
  for (const s of $$('main > section')) s.hidden = s.id !== `tab-${name}`;
}
for (const t of $$('.tab')) t.onclick = () => showTab(t.dataset.tab);

// ---- Opportunities ----

function renderDrops({ lastRun, lastTs, drops, minDropPct }) {
  const run = lastRun ? `Última coleta ${hhmm(lastRun)} (há ${minutesAgo(lastRun)} min)` : 'Coletor sem registro';
  $('#status').textContent = run + (lastTs ? ` · último preço novo ${hhmm(lastTs)}` : '');
  // Collector runs every 5 min; 15 min without a run means it stopped.
  $('#status').classList.toggle('stale', !lastRun || minutesAgo(lastRun) > 15);
  if (!drops.length) {
    $('#drops').replaceChildren(el('p', { className: 'empty', textContent: `Nenhuma queda ≥${minDropPct}% agora.` }));
    return;
  }
  $('#drops').replaceChildren(table(['Item', 'Atual', 'Média 6h', 'Queda', 'Vol.'], drops.map(d => ({
    title: d.en && d.en !== d.item_name ? `${d.en} · ${d.type}` : d.type,
    cells: [
      [d.item_name, 'name'],
      [price(d.price_div, d.chaos_per_div, 'c'), 'num'],
      [price(d.avg_div, d.chaos_per_div, 'c'), 'num dim'],
      [`-${d.drop_pct.toFixed(0)}%`, 'num drop'],
      [`${+d.volume_div.toPrecision(3)}`, 'num dim'],
    ],
  }))));
}

// ---- On-screen keypads (no keyboard: the overlay never takes focus from the game) ----

// One on-screen key applied to a field value. Decimals only where they make sense.
function keyInput(v, k, decimal) {
  if (k === 'back') return v.slice(0, -1);
  if (k === 'clear') return '';
  if (k === '.') return decimal && !v.includes('.') ? (v || '0') + '.' : v;
  if (v.length >= 9) return v;
  return v === '0' || v === '' ? k.replace(/^0+(?=\d)/, '') : v + k;
}

// The keypads share the keys; data-target says which field they type into.
for (const key of $$('.keypad button:not([id])')) {
  key.onclick = () => {
    const k = key.dataset.k ?? key.textContent;
    if (key.closest('.keypad').dataset.target === 'markets') {
      marketOpts.qty = keyInput(marketOpts.qty, k, false);
      return onQtyChange();
    }
    flip[flip.field] = keyInput(flip[flip.field], k, true);
    updateFlip();
  };
}

// ---- Order book read from the screen (F2, src/book.js) ----

// Ratios as the game writes them: "1 : 11.67", "11 : 1". Two decimals, like the panel.
const num2 = n => String(+n.toFixed(2));
const ratioStr = r => (r ? `${num2(r.want)} : ${num2(r.have)}` : '?');
const stockStr = s => (s == null ? '?' : s.toLocaleString('pt-BR'));

function renderBook(msg) {
  const box = $('#book');
  if (msg.reading) return box.replaceChildren(el('p', { className: 'dim', textContent: 'Lendo o livro…' }));
  if (msg.error) return box.replaceChildren(el('p', { className: 'msg err', textContent: msg.error }));
  const ask = msg.available.find(r => r.price != null), bid = msg.competing.find(r => r.price != null);
  // A price in the panel's own orientation ("1 : x" or "x : 1").
  const wantIsOne = (ask ?? bid)?.ratio?.want === 1;
  const asRatio = p => (wantIsOne ? `1 : ${num2(p)}` : `${num2(1 / p)} : 1`);
  const lines = [
    ask && `Comprar já (livro): ${ratioStr(ask.ratio)} · ${stockStr(ask.stock)} ${msg.wantName} disponíveis`,
    bid && `Topo das ordens: ${ratioStr(bid.ratio)} · ${stockStr(bid.stock)} ${msg.haveName} na fila`,
    ask && bid && `Spread agora: ${pct(ask.price / bid.price - 1)}`,
    msg.ggg && ask && `Mediana GGG 24h: ${asRatio(msg.ggg)} · comprar já sai ${signedPct(ask.price / msg.ggg - 1)} vs a mediana`,
  ].filter(Boolean);
  const rows = Math.max(msg.available.length, msg.competing.length);
  const cell = r => (r ? [ratioStr(r.ratio) + (r.rest ? ' +' : ''), stockStr(r.stock)] : ['', '']);
  box.replaceChildren(
    el('p', { className: 'book-title' }, [
      el('b', { textContent: `${msg.wantName} ← ${msg.haveName}` }),
      el('span', { className: 'dim small', textContent: ` · lido ${hhmm(msg.ts)} (${(msg.ms / 1000).toFixed(1)} s)` }),
    ]),
    ...lines.map(t => el('p', { className: 'small', textContent: t })),
    table(['Disponível', 'Estoque', 'Concorrente', 'Estoque'], Array.from({ length: rows }, (_, i) => ({
      cells: [...cell(msg.available[i]), ...cell(msg.competing[i])].map((t, j) => [t, j % 2 ? 'num dim' : 'num']),
    }))),
    el('p', { className: 'dim small', textContent: '"?" = não deu para ler com certeza · "+" = soma do resto do livro · a aba Mercados usa esta leitura por 1h'
      + (msg.issues.length ? ` · ${msg.issues.join(' · ')}` : '') }),
  );
}

window.poe.onBook(msg => {
  showTab('flip');
  renderBook(msg);
  if (!msg.reading && !msg.error) refreshMarkets();
});

// ---- Flip calculator: buy in one currency, sell in the same or another ----

const CUR = { chaos: 'c', exalted: 'ex', divine: 'div' };
const defaultCur = () => (game === 'poe2' ? 'exalted' : 'chaos');
const flip = { field: 'buyAmount' };

function resetFlip() {
  Object.assign(flip, { field: 'buyAmount', buyAmount: '', buyQty: '1', sellAmount: '', sellQty: '1', buyCurrency: defaultCur(), sellCurrency: defaultCur() });
}

const fmt = n => (Math.abs(n) >= 100 ? n.toFixed(0) : String(+n.toPrecision(3)));

function renderFlip({ rates, ratesTs, result, error } = {}) {
  for (const f of $$('[data-flip]')) {
    f.textContent = flip[f.dataset.flip];
    f.classList.toggle('active', f.dataset.flip === flip.field);
  }
  for (const t of $$('[data-flip-cur]')) {
    for (const b of t.children) b.classList.toggle('active', b.dataset.v === flip[t.dataset.flipCur]);
  }
  if (!rates) return;
  $('#flip-rates').textContent = rates.exalted || rates.chaos
    ? `1 div = ${[rates.exalted && `${fmt(rates.exalted)} ex`, rates.chaos && `${fmt(rates.chaos)} c`].filter(Boolean).join(' = ')}`
      + (ratesTs ? ` · cotação de ${hhmm(ratesTs)}` : '')
    : 'Sem cotação coletada nesta liga.';
  if (error) {
    $('#flip-result').replaceChildren(el('p', { className: 'msg err', textContent: error }));
  } else if (!result) {
    $('#flip-result').replaceChildren(el('p', { className: 'dim', textContent: 'Toque num campo e digite os preços de compra e de venda.' }));
  } else {
    const cls = result.margin >= 0 ? 'drop' : 'loss';
    const sign = n => (n > 0 ? '+' : '');
    $('#flip-result').replaceChildren(
      el('div', { className: `flip-margin ${cls}`, textContent: `${sign(result.margin)}${fmt(result.margin * 100)}%` }),
      el('p', {}, [
        `Lucro por volta (${flip.buyQty} un.): `,
        el('b', { className: cls, textContent: `${sign(result.profitBuyCurrency)}${fmt(result.profitBuyCurrency)} ${CUR[flip.buyCurrency]}` }),
        el('span', { className: 'dim', textContent: ` ≈ ${signed(result.profitDiv)}` }),
      ]),
    );
  }
}

let flipSeq = 0;
async function updateFlip() {
  renderFlip();
  if (!league) return;
  const side = s => ({ amount: Number(flip[`${s}Amount`]), currency: flip[`${s}Currency`], qty: Number(flip[`${s}Qty`]) });
  // Each key press asks main; answers can arrive out of order, so only the latest one is shown.
  const seq = ++flipSeq;
  const res = await window.poe.flip(game, league, side('buy'), side('sell'));
  if (seq === flipSeq) renderFlip(res);
}

for (const f of $$('[data-flip]')) f.onclick = () => { flip.field = f.dataset.flip; renderFlip(); };
for (const t of $$('[data-flip-cur]')) {
  for (const b of t.children) b.onclick = () => { flip[t.dataset.flipCur] = b.dataset.v; updateFlip(); };
}
$('#flip-reset').onclick = () => { resetFlip(); updateFlip(); };

// ---- Candidate markets (GGG hourly digests): buy an item in one currency, sell it in another ----

// Window, capital and cycle time, picked with the toggles and kept between sessions.
const marketOpts = {
  hours: Number(localStorage.getItem('marketHours') ?? 24),
  capitalDiv: Number(localStorage.getItem('marketCapital') ?? 20),
  cycleHours: Number(localStorage.getItem('marketCycle') ?? 1.5), // measured in game 05/12
  returnBy: localStorage.getItem('marketReturn') ?? 'order', // convert back with an order or from the book
  qty: localStorage.getItem('marketQty') ?? '', // units in the lot; empty = one cycle of what capital and market allow
};
// Currencies you trade with, per game: markets buying or selling in another one are hidden. At least two.
const BASE_KEYS = ['chaos', 'exalted', 'divine'];
const basesFor = g => (localStorage.getItem(`marketBases:${g}`) ?? BASE_KEYS.join(',')).split(',').filter(b => BASE_KEYS.includes(b));
const MARKET_TOGGLES = { '#markets-hours': ['hours', 'marketHours'], '#markets-capital': ['capitalDiv', 'marketCapital'], '#markets-cycle': ['cycleHours', 'marketCycle'], '#markets-return': ['returnBy', 'marketReturn'] };
const toggleValue = v => (Number.isNaN(Number(v)) ? v : Number(v));

// A price as the game's order screen shows it: "8.5 div", or "1 c por 58" for cheap items.
// Only from 10 per unit up: rounding "1 por 2.7" to 3 would move the price by 10%.
function marketPrice(p) {
  return p >= 0.1 ? { amount: fmt(p), qty: '1' } : { amount: '1', qty: String(Math.round(1 / p)) };
}
const priceText = (p, cur) => {
  const { amount, qty } = marketPrice(p);
  return qty === '1' ? `${amount} ${CUR[cur]}` : `${amount} ${CUR[cur]} por ${qty}`;
};

// Fills the calculator with a market's typical prices, to check it against today's rates.
function flipFrom(m) {
  // The whole-number orders when there are; otherwise the typical prices (a book read wins).
  const o = m.order && { amount: String(m.order.pay), qty: String(m.order.units) };
  const b = o ?? marketPrice(m.live?.buy ?? m.buyPrice);
  const s = m.order ? { amount: String(m.order.get), qty: String(m.order.units) } : marketPrice(m.live?.sell ?? m.sellPrice);
  Object.assign(flip, { field: 'buyAmount', buyAmount: b.amount, buyQty: b.qty, buyCurrency: m.buy, sellAmount: s.amount, sellQty: s.qty, sellCurrency: m.sell });
  showTab('flip');
  updateFlip();
}

const pairKey = (x, y) => [x, y].sort().join('-');
const pct = x => `${fmt(x * 100)}%`;
const signedPct = x => `${x >= 0 ? '+' : ''}${pct(x)}`;
// The last hour against the window's median: an arrow when it moved 5 points or more.
const TREND_POINTS = 0.05;
function trend(m) {
  if (m.lastMargin == null) return { arrow: '', text: 'sem troca nas duas moedas na última hora' };
  // Re-priced from a book read: the margin shown is no longer the GGG median to compare with.
  if (m.live) return { arrow: '', text: `última hora na GGG ${signedPct(m.lastMargin)}` };
  const d = m.lastMargin - m.margin;
  const text = `última hora ${signedPct(m.lastMargin)} (mediana ${signedPct(m.margin)})`;
  if (d >= TREND_POINTS) return { arrow: ' ▲', text };
  if (d <= -TREND_POINTS) return { arrow: ' ▼', text };
  return { arrow: '', text };
}

// What a book read (F2) changed: which steps use the price read on screen, and the GGG margin it replaced.
function liveText(m) {
  const { legs, buy, sell, conv, ts } = m.live;
  const tag = on => (on ? ' (livro)' : ' (GGG)');
  return ` · 📷 livro lido ${hhmm(ts)}: compra ${priceText(buy, m.buy)}${tag(legs.buy != null)}`
    + ` · venda ${priceText(sell, m.sell)}${tag(legs.sell != null)}`
    + ` · ${CUR[m.sell]}→${CUR[m.buy]} ${fmt(conv)}${tag(legs.convOrder != null)}`
    + ` · mediana GGG era ${signedPct(m.orderMargin)}`;
}

// "45min", "4h30", "2.5 d"
function duration(h) {
  if (h >= 24) return `${fmt(h / 24)} d`;
  const min = Math.round(h * 60);
  if (min < 60) return `${min}min`;
  return `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
}

// The orders to type in game (whole amounts on both sides), next to the price per unit.
function orderText(m) {
  const per = ` (${priceText(m.live?.buy ?? m.buyPrice, m.buy)} → ${priceText(m.live?.sell ?? m.sellPrice, m.sell)} cada)`;
  if (!m.order) return ` · lote pequeno demais para uma ordem inteira${per}`;
  const { units, pay, get, margin, profitDiv } = m.order;
  return ` · ordens no jogo: compre ${units} por ${pay} ${CUR[m.buy]}, venda ${units === 1 ? 'a unidade' : `os ${units}`} por ${get} ${CUR[m.sell]}${per}`
    + ` · com o arredondamento ${signedPct(margin)} (preço médio: ${signedPct(m.margin)}), lucro ${price(profitDiv)} por ciclo`;
}

// A lot bigger than everything the market trades in an hour will likely move the price.
function lotText(m) {
  const { qty, cycles, hours, profitDiv, costDiv, limit, marketShare } = m.lot;
  return ` · lote de ${qty} un. = ${fmt(qty * m.unitDiv)} div: ${cycles} ciclo${cycles > 1 ? 's' : ''} de até ${m.units} un.`
    + ` (limite: ${limit === 'capital' ? 'seu capital' : '10% do mercado'}), ${duration(hours)}`
    + ` · lucro ${price(profitDiv)}, ${price(m.profitHourDiv)}/h · precisa de ${price(costDiv)} por ciclo`
    + ` · o lote é ${pct(marketShare)} do que o mercado troca por hora`
    + (marketShare > 1 ? ' ⚠ mais que o mercado inteiro numa hora: o preço provavelmente cede' : '');
}

function renderMarkets({ lastHour, rates, spreads = {}, list }) {
  for (const [sel, [key]] of Object.entries(MARKET_TOGGLES)) {
    for (const b of $$(`${sel} button`)) b.classList.toggle('active', toggleValue(b.dataset.v) === marketOpts[key]);
  }
  $('#markets-qty').textContent = marketOpts.qty || 'auto';
  $('#markets-qty').classList.toggle('dim', !marketOpts.qty);
  const bases = basesFor(game);
  for (const b of $$('#markets-bases button')) b.classList.toggle('active', bases.includes(b.dataset.v));
  // The cheapest currency you trade with (most units per divine): chaos in PoE1, exalts in PoE2.
  const cheap = ['chaos', 'exalted'].filter(b => bases.includes(b) && rates?.[b]).sort((a, b) => rates[b] - rates[a])[0];
  small = cheap ? { unit: CUR[cheap], perDiv: rates[cheap] } : { unit: 'c', perDiv: rates?.chaos ?? null };
  if (!lastHour) {
    $('#markets-status').textContent = 'Sem dados da GGG nesta liga ainda.';
    $('#markets-note').textContent = '';
    $('#markets').replaceChildren();
    return;
  }
  const r = [rates.exalted && `${fmt(rates.exalted)} ex`, rates.chaos && `${fmt(rates.chaos)} c`].filter(Boolean).join(' = ');
  $('#markets-status').textContent = `Trocas até ${hhmm(Date.parse(lastHour) + 3600_000)} · 1 div = ${r || '?'} · medianas por hora`;
  // The margin assumes your orders fill at the hour's average price. Taking the book instead
  // pays each pair's spread (in game 05/12: Fracturing +28% with orders, -11% taking the book).
  const conv = Object.entries(spreads).map(([k, s]) => `${k.split('-').map(c => CUR[c]).join('↔')} ${pct(s)}`).join(' · ');
  $('#markets-note').textContent = 'Margem com ordens: vale se suas ordens executarem no preço médio. '
    + 'Pegando o que está no livro, cada conversão custa parte da faixa da hora'
    + (conv ? `: ${conv}` : '') + '.';
  if (!list.length) {
    $('#markets').replaceChildren(el('p', { className: 'empty', textContent: 'Nenhum mercado com margem recorrente.' }));
    return;
  }
  const book = marketOpts.returnBy === 'book';
  const lot = list.some(m => m.lot);
  const headers = ['Item', 'Compra', 'Vende', book ? 'C/ livro' : 'C/ ordens', 'Horas', ...(lot ? ['Lucro', 'Tempo'] : ['Lucro/h'])];
  $('#markets').replaceChildren(table(headers, list.map(m => {
    const t = trend(m);
    const spread = spreads[pairKey(m.buy, m.sell)];
    return {
      title: `${m.name}${m.en && m.en !== m.name ? ` (${m.en})` : ''} · margem ≥5% em ${m.hitHours} de ${m.hours} horas com troca nas duas moedas (de ${m.of})`
        + ` · no pior quarto das horas ${signedPct(m.lowMargin)} · ${t.text}`
        + (book ? ` · c/ ordens ${signedPct(m.orderMargin)}, menos a faixa ${CUR[m.sell]}↔${CUR[m.buy]} de ${pct(spread)}` : '')
        + (m.live ? liveText(m) : '')
        + ` · volume ${fmt(m.volDiv / m.of * 24)} div/dia`
        + (m.lot ? lotText(m) : ` · por ciclo: ${m.units} un. = ${fmt(m.turnoverDiv)} div`)
        + orderText(m)
        + ' · clique para abrir no Flip',
      onclick: () => flipFrom(m),
      cells: [
        [m.name, 'name'],
        ...(m.order
          ? [[`${m.order.pay} ${CUR[m.buy]} por ${m.order.units}`, 'num'], [`${m.order.get} ${CUR[m.sell]} por ${m.order.units}`, 'num']]
          : [[priceText(m.live?.buy ?? m.buyPrice, m.buy), 'num dim'], [priceText(m.live?.sell ?? m.sellPrice, m.sell), 'num dim']]),
        // The margin of the orders you would type (whole amounts), when there are.
        [(m.live ? '📷 ' : '') + signedPct(m.order?.margin ?? m.margin) + (m.live ? '' : t.arrow), 'num ' + ((m.order?.margin ?? m.margin) >= 0 ? 'drop' : 'loss')],
        [`${m.hitHours}/${m.hours}`, 'num'],
        ...(m.lot
          ? [[price(m.lot.profitDiv), 'num'], [(m.lot.marketShare > 1 ? '⚠ ' : '') + duration(m.lot.hours), 'num']]
          : [[price(m.profitHourDiv), 'num']]),
      ],
    };
  })));
}

for (const [sel, [key, storeKey]] of Object.entries(MARKET_TOGGLES)) {
  for (const b of $$(`${sel} button`)) {
    b.onclick = () => { marketOpts[key] = toggleValue(b.dataset.v); localStorage.setItem(storeKey, b.dataset.v); refreshMarkets(); };
  }
}

for (const b of $$('#markets-bases button')) {
  b.onclick = () => {
    const on = basesFor(game);
    const next = on.includes(b.dataset.v) ? on.filter(x => x !== b.dataset.v) : [...on, b.dataset.v];
    if (next.length < 2) return; // a flip needs a currency to buy in and another to sell in
    localStorage.setItem(`marketBases:${game}`, BASE_KEYS.filter(x => next.includes(x)).join(','));
    refreshMarkets();
  };
}

// Qtd: tapping the field opens its keypad, OK closes it. Each key re-ranks the list.
$('#markets-qty').onclick = () => { $('[data-target=markets]').hidden = !$('[data-target=markets]').hidden; };
$('#markets-qty-ok').onclick = () => { $('[data-target=markets]').hidden = true; };
function onQtyChange() {
  localStorage.setItem('marketQty', marketOpts.qty);
  refreshMarkets();
}

let marketsSeq = 0;
async function refreshMarkets() {
  if (!league) return;
  // Answers can arrive out of order while typing a quantity, so only the latest one is shown.
  const seq = ++marketsSeq;
  const res = await window.poe.markets(game, league, { ...marketOpts, qty: Number(marketOpts.qty) || 0, bases: basesFor(game) });
  if (seq === marketsSeq) renderMarkets(res);
}

// ---- Refresh ----

async function refresh() {
  try {
    renderLeagues(await window.poe.leagues(game));
    if (!league) return;
    renderDrops(await window.poe.drops(game, league));
    await updateFlip(); // rates may have changed
    await refreshMarkets();
  } catch (e) {
    $('#status').textContent = `Erro: ${e.message}`;
  }
}

resetFlip();
renderFlip();
renderGames();
refresh();
setInterval(refresh, REFRESH_MS);
