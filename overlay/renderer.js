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
  giro.item = null;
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

// One key, from the on-screen keypad or the real keyboard, into the flip fields or the markets Qtd.
// The first digit after a field is picked replaces its value (a qty of "1" + "60" is 60, not 160).
let fresh = false;
const freshInput = (v, k, decimal) => {
  const replace = fresh && k !== 'back' && k !== 'clear';
  fresh = false;
  return keyInput(replace ? '' : v, k, decimal);
};

function applyKey(target, k) {
  if (target === 'giro') return giroKey(k);
  // What you hold of a currency, typed in the Markets tab: it filters and sizes the list.
  if (target === 'markets' && marketField !== 'qty') {
    const h = holdingsFor(game);
    h[marketField] = freshInput(h[marketField] ?? '', k, true);
    localStorage.setItem(`marketHoldings:${game}`, JSON.stringify(h));
    return refreshMarkets();
  }
  // Qtd in the Flip tab is the Markets' Qtd: one value, typed from either tab.
  if (target === 'markets' || flip.field === 'lot') {
    marketOpts.qty = freshInput(marketOpts.qty, k, false);
    return onQtyChange();
  }
  flip[flip.field] = freshInput(flip[flip.field], k, true);
  // A key in a filled field makes it yours; C gives it back to the calculation.
  const auto = AUTO_OF[flip.field];
  if (auto) flip.auto[auto] = k === 'clear';
  if (flip.field === 'target') localStorage.setItem('flipTarget', flip.target);
  updateFlip();
}

// The keypads share the keys; data-target says which field they type into.
for (const key of $$('.keypad button:not([id])')) {
  key.onclick = () => applyKey(key.closest('.keypad').dataset.target, key.dataset.k ?? key.textContent);
}

// Real keyboard: tapping a field turns typing on (main then takes the number keys from the game);
// Enter/Esc, hiding the overlay or a pause turn it off. Tab goes to the next flip field.
const FLIP_FIELDS = ['buyAmount', 'buyQty', 'target', 'lot', 'sellQty', 'sellAmount'];
let typingTarget = null;

function startTyping(target) {
  typingTarget = target;
  fresh = true;
  window.poe.typing(true);
}

window.poe.onTyping(on => {
  if (!on) typingTarget = null;
  document.body.classList.toggle('typing', on);
  for (const t of $$('.typing-hint')) t.hidden = !on;
});

window.poe.onTypingKey(k => {
  if (!typingTarget) return;
  if (k === 'enter') return window.poe.typing(false);
  if (k === 'tab') {
    if (typingTarget === 'giro') {
      giro.field = GIRO_FIELDS[(GIRO_FIELDS.indexOf(giro.field) + 1) % GIRO_FIELDS.length];
      fresh = true;
      return renderGiro();
    }
    if (typingTarget === 'markets') {
      marketField = MARKET_FIELDS[(MARKET_FIELDS.indexOf(marketField) + 1) % MARKET_FIELDS.length];
      fresh = true;
      return renderMarketFields();
    }
    if (typingTarget !== 'flip') return;
    { const fs = flipFields(); flip.field = fs[(fs.indexOf(flip.field) + 1) % fs.length]; }
    fresh = true;
    return renderFlip();
  }
  applyKey(typingTarget, k);
});

// Done typing on a click anywhere but a field or a keypad, or when the mouse leaves the overlay
// (on its way to click in the game, which the overlay cannot see).
const KEEPS_TYPING = '[data-flip], [data-giro], [data-hold], .keypad, #markets-qty';
document.addEventListener('click', e => {
  if (typingTarget && !e.target.closest(KEEPS_TYPING)) window.poe.typing(false);
});
document.documentElement.addEventListener('mouseleave', () => { if (typingTarget) window.poe.typing(false); });

// ---- Order book read from the screen (F2, src/book.js) ----

// Ratios as the game writes them: "1 : 11.67", "11 : 1". Two decimals, like the panel.
const num2 = n => String(+n.toFixed(2));
const ratioStr = r => (r ? `${num2(r.want)} : ${num2(r.have)}` : '?');
const stockStr = s => (s == null ? '?' : s.toLocaleString('pt-BR'));

// What the book box says before any read; shown again when a market is opened from Mercados.
const BOOK_HINT = $('#book').innerHTML;

function renderBook(msg) {
  const box = $('#book');
  if (msg.reading) return box.replaceChildren(el('p', { className: 'dim', textContent: 'Lendo o livro…' }));
  if (msg.error) {
    // The stale check can be wrong: the player can say the list is this item's and use the read.
    const force = msg.stale && el('button', { className: 'action', textContent: 'Não é: usar esta leitura',
      title: 'Use só se a lista na tela já é do item atual',
      onclick: () => { force.disabled = true; window.poe.bookForce(); } });
    return box.replaceChildren(el('p', { className: 'msg err', textContent: msg.error }), ...(force ? [force] : []));
  }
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
    ...(msg.unused ? [el('p', { className: 'msg err', textContent: 'Esta leitura não vai para a aba Mercados: o melhor disponível ficou abaixo do melhor concorrente, então algum preço foi mal lido. Aperte F2 de novo.' })] : []),
    ...lines.map(t => el('p', { className: 'small', textContent: t })),
    table(['Disponível', 'Estoque', 'Concorrente', 'Estoque'], Array.from({ length: rows }, (_, i) => ({
      cells: [...cell(msg.available[i]), ...cell(msg.competing[i])].map((t, j) => [t, j % 2 ? 'num dim' : 'num']),
    }))),
    el('p', { className: 'dim small', textContent: '"?" = não deu para ler com certeza · "+" = soma do resto do livro'
      + (msg.unused ? ' · leitura descartada pela aba Mercados' : ' · a aba Mercados usa esta leitura por 1h')
      + (msg.issues.length ? ` · ${msg.issues.join(' · ')}` : '') }),
  );
}

// The trade currencies' GGG ids (src/candidates.js BASES): in a book read, the item is the other side.
const BASE_IDS = ['Currency/CurrencyRerollRare', 'Currency/CurrencyAddModToRare', 'Currency/CurrencyModValues'];

const BASE_KEY = Object.fromEntries(BASE_IDS.map((id, i) => [id, ['chaos', 'exalted', 'divine'][i]]));

window.poe.onBook(msg => {
  if (giroTakes(msg)) return giroBook(msg);
  showTab('flip');
  renderBook(msg);
  if (msg.want) {
    const [id, name] = BASE_IDS.includes(msg.want) ? [msg.have, msg.haveName] : [msg.want, msg.wantName];
    flip.item = { id, name };
    // The book of an item bought with a trade currency: fill the buy and pick where to sell it.
    if (BASE_KEY[msg.have] && !BASE_KEY[msg.want] && !msg.unused) flipFromBook(msg);
    updateFlip();
  }
  if (!msg.reading && !msg.error) refreshMarkets();
});

// Buy at the top of the orders (as the markets do; the cheapest offer if that row was not read),
// sell in the currency of the item's best market (chaos -> item -> ex or div), lot for lot.
function flipFromBook(msg) {
  const p = msg.competing.find(r => r.price != null)?.price ?? msg.available.find(r => r.price != null)?.price;
  if (!p) return;
  const buyCurrency = BASE_KEY[msg.have];
  const m = lastMarkets.find(x => x.item === msg.want && x.buy === buyCurrency);
  const sellCurrency = m?.sell ?? (defaultCur() !== buyCurrency ? defaultCur() : 'divine');
  const b = marketPrice(p);
  Object.assign(flip, { field: 'buyAmount', buyAmount: b.amount, buyQty: b.qty, buyCurrency, sellQty: b.qty, sellCurrency,
    sellAmount: '', backGive: '', backGet: '', auto: { sell: true, back: true } });
}

// ---- Flip calculator: buy in one currency, sell in the same or another ----

const CUR = { chaos: 'c', exalted: 'ex', divine: 'div' };
const defaultCur = () => (game === 'poe2' ? 'exalted' : 'chaos');
const flip = { field: 'buyAmount', auto: {} };

// The sale price and the trade back fill themselves (auto) until typed in: the sale from the meta
// (% of profit on the round, kept between sessions), the trade back from poe.ninja's rate.
const AUTO_OF = { sellAmount: 'sell', backGive: 'back', backGet: 'back' };
const savedTarget = () => localStorage.getItem('flipTarget') ?? '10';

function resetFlip() {
  Object.assign(flip, { field: 'buyAmount', buyAmount: '', buyQty: '1', sellAmount: '', sellQty: '1', backGive: '', backGet: '', buyCurrency: defaultCur(), sellCurrency: defaultCur(), item: null,
    target: savedTarget(), auto: { sell: true, back: true } });
}

// What main filled, into the fields still on auto.
function applyFill(fill) {
  if (!fill) return;
  const str = n => (n == null ? '' : String(n));
  if (flip.auto.sell) flip.sellAmount = str(fill.sellAmount);
  if (flip.auto.back) { flip.backGive = str(fill.back?.give); flip.backGet = str(fill.back?.get); }
}

const fmt = n => (Math.abs(n) >= 100 ? n.toFixed(0) : String(+n.toPrecision(3)));
const fmt2 = n => String(+n.toFixed(2)); // profits: to the hundredth, however big

// The Volta row (the sell currency traded back into the buy currency) only for cross-currency flips.
const crossFlip = () => flip.buyCurrency !== flip.sellCurrency;
const flipFields = () => FLIP_FIELDS.concat(crossFlip() ? ['backGive', 'backGet'] : []);

function renderFlip({ rates, ratesTs, result, error } = {}) {
  $('#flip-back-row').hidden = !crossFlip();
  if (!flipFields().includes(flip.field)) flip.field = 'buyAmount';
  $('[data-back-cur=give]').textContent = CUR[flip.sellCurrency];
  $('[data-back-cur=get]').textContent = CUR[flip.buyCurrency];
  if (!result) $('#flip-breakeven').textContent = '';
  for (const f of $$('[data-flip]')) {
    f.textContent = f.dataset.flip === 'lot' ? marketOpts.qty || 'auto' : flip[f.dataset.flip];
    if (f.dataset.flip === 'lot') f.classList.toggle('dim', !marketOpts.qty);
    f.classList.toggle('active', f.dataset.flip === flip.field);
    f.classList.toggle('auto', !!flip.auto[AUTO_OF[f.dataset.flip]]);
  }
  for (const t of $$('[data-flip-cur]')) {
    for (const b of t.children) b.classList.toggle('active', b.dataset.v === flip[t.dataset.flipCur]);
  }
  renderFlipHead();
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
    const units = result.profitUnits;
    const be = result.breakEvenRate, b = CUR[flip.buyCurrency], s = CUR[flip.sellCurrency];
    // Quoted as "1 of the dearer currency = N of the cheaper one" (1 c = 28 ex, never 1 ex = 0.0357 c).
    $('#flip-breakeven').textContent = be ? `empata: 1 ${be >= 1 ? `${b} = ${fmt2(be)} ${s}` : `${s} = ${fmt2(1 / be)} ${b}`}` : '';
    $('#flip-result').replaceChildren(
      el('div', { className: `flip-margin ${cls}`, textContent: `${sign(result.margin)}${fmt2(result.margin * 100)}%` }),
      el('p', {}, [
        `Lucro por volta (${flip.buyQty} un.): `,
        el('b', { className: cls, textContent: `${sign(result.profitBuyCurrency)}${fmt2(result.profitBuyCurrency)} ${b}` }),
        el('span', { className: 'dim', textContent: ` ≈ ${signed(result.profitDiv)}` }),
      ]),
      ...lotLine(result, cls, sign, b, s),
      el('p', { className: 'dim small', textContent: (units >= 0
        ? `Vendendo só o bastante para recuperar o que pagou, sobram ${fmt2(units)} un.`
        : `Para recuperar o que pagou, faltam ${fmt2(-units)} un.`)
        + (be ? (result.traded ? ' · com a volta digitada' : ' · volta pela cotação do poe.ninja') : '') }),
    );
  }
}

// With a Qtd, the whole lot: what to pay, what to receive and the profit for that many units.
// The amounts as typed in game for the lot: 60 units at 8.5 c = 510 c.
function lotLine(result, cls, sign, b, s) {
  const q = Number(marketOpts.qty);
  if (!(q > 0)) return [];
  const per = q / Number(flip.buyQty), profit = result.profitBuyCurrency * per;
  return [el('p', {}, [
    `Para ${q} un.: pago ${fmt2(Number(flip.buyAmount) * per)} ${b} · recebo ${fmt2(Number(flip.sellAmount) / Number(flip.sellQty) * q)} ${s} · lucro `,
    el('b', { className: cls, textContent: `${sign(profit)}${fmt2(profit)} ${b}` }),
    el('span', { className: 'dim', textContent: ` ≈ ${signed(result.profitDiv * per)}` }),
  ])];
}

// The flip's item on top, with a button to copy its name (to paste in the game's search).
let headName;
function renderFlipHead() {
  const name = flip.item?.name ?? null;
  if (name === headName) return; // redrawn on every key: leave the "Copiado" feedback alone
  headName = name;
  if (!name) return $('#flip-head').replaceChildren(el('p', { className: 'dim small', textContent: 'Sem item: clique num mercado na aba Mercados ou aperte F2.' }));
  const btn = el('button', { className: 'copy', textContent: 'Copiar', title: 'Copia o nome para colar na busca do jogo' });
  const copy = () => {
    window.poe.copy(name);
    btn.textContent = 'Copiado ✓';
    setTimeout(() => { btn.textContent = 'Copiar'; }, 1500);
  };
  btn.onclick = copy;
  $('#flip-head').replaceChildren(el('b', { className: 'flip-name', textContent: name, title: 'Clique para copiar', onclick: copy }), btn);
}

const flipSide = s => ({ amount: Number(flip[`${s}Amount`]), currency: flip[`${s}Currency`], qty: Number(flip[`${s}Qty`]) });
// A trade back still on auto is poe.ninja's rate, not one you made: not sent as typed.
const flipBack = () => (flip.auto.back ? null : { give: Number(flip.backGive), get: Number(flip.backGet) });
const flipTarget = () => (flip.target === '' ? null : Number(flip.target) / 100);

let flipSeq = 0;
async function updateFlip() {
  renderFlip();
  if (!league) return;
  // Each key press asks main; answers can arrive out of order, so only the latest one is shown.
  const seq = ++flipSeq;
  const res = await window.poe.flip(game, league, flipSide('buy'), flipSide('sell'), flipBack(), flipTarget(), flip.auto);
  if (seq !== flipSeq) return;
  applyFill(res.fill);
  renderFlip(res);
}

for (const f of $$('[data-flip]')) f.onclick = () => { flip.field = f.dataset.flip; renderFlip(); startTyping('flip'); };
for (const t of $$('[data-flip-cur]')) {
  for (const b of t.children) b.onclick = () => { flip[t.dataset.flipCur] = b.dataset.v; updateFlip(); };
}
$('#flip-reset').onclick = () => { resetFlip(); updateFlip(); };
$('#flip-ok').onclick = () => window.poe.typing(false); // like Enter: done typing, keys go back to the game

// ---- Flip history: the flip on screen, saved with a button ----

const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const dayMonthTime = iso => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const sideText = (amount, cur, qty) => `${fmt(amount)} ${CUR[cur]}${qty === 1 ? '' : ` por ${fmt(qty)}`}`;

function renderHistory({ list, dayDiv, error }, savedMsg = '') {
  $('#flip-save-msg').textContent = error ?? savedMsg;
  $('#flip-save-msg').classList.toggle('err', !!error);
  $('#flip-day').textContent = list.length ? `· hoje ${signed(dayDiv)}` : '';
  if (!list.length) {
    $('#flip-history').replaceChildren(el('p', { className: 'dim small', textContent: 'Nenhum flip registrado nesta liga.' }));
    return;
  }
  const t = table(['Quando', 'Item', 'Compra → Venda', 'Margem', 'Lucro', ''], list.map(f => ({
    title: `Pago ${sideText(f.buy_amount, f.buy_currency, f.buy_qty)} · entrego por ${sideText(f.sell_amount, f.sell_currency, f.sell_qty)}`
      + (f.back_give ? ` · volta ${fmt2(f.back_give)} ${CUR[f.sell_currency]} → ${fmt2(f.back_get)} ${CUR[f.buy_currency]}` : '')
      + ` · lucro ${fmt2(f.profit_buy)} ${CUR[f.buy_currency]} ≈ ${signed(f.profit_div)}`,
    cells: [
      [dayMonthTime(f.ts), 'dim small'],
      [f.item_name ?? '—', 'name'],
      [`${sideText(f.buy_amount, f.buy_currency, f.buy_qty)} → ${sideText(f.sell_amount, f.sell_currency, f.sell_qty)}`, 'num'],
      [signedPct(f.margin), 'num ' + (f.margin >= 0 ? 'drop' : 'loss')],
      [`${f.profit_buy > 0 ? '+' : ''}${fmt2(f.profit_buy)} ${CUR[f.buy_currency]}`, 'num'],
      ['✕', 'num del'],
    ],
  })));
  // The ✕ cell deletes that record.
  [...t.tBodies[0].rows].forEach((tr, i) => {
    const x = tr.cells[5];
    x.title = 'Apagar este registro';
    x.onclick = async () => renderHistory(await window.poe.flipDelete(game, league, list[i].id, dayStart()));
  });
  $('#flip-history').replaceChildren(t);
}

async function refreshHistory() {
  if (league) renderHistory(await window.poe.flipHistory(game, league, dayStart()));
}

$('#flip-save').onclick = async () => {
  if (!league) return;
  const res = await window.poe.flipSave(game, league, { item: flip.item, buy: flipSide('buy'), sell: flipSide('sell'), back: flipBack(), dayStart: dayStart() });
  renderHistory(res, res.error ? '' : `Registrado às ${hhmm(new Date().toISOString())}.`);
};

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
// What you have of each currency now, per game ({ chaos: '22' }): with any filled in, each market
// turns over only your stock of the currency it buys in (src/candidates.js byProfitPerHour).
const holdingsFor = g => JSON.parse(localStorage.getItem(`marketHoldings:${g}`) ?? '{}');
const heldNow = () => {
  const h = holdingsFor(game);
  const out = Object.fromEntries(BASE_KEYS.map(b => [b, Number(h[b]) || 0]));
  return Object.values(out).some(v => v > 0) ? out : null;
};
const MARKET_FIELDS = ['chaos', 'exalted', 'divine', 'qty'];
let marketField = 'qty'; // the Markets field the keypad types into
const MARKET_TOGGLES = { '#markets-hours': ['hours', 'marketHours'], '#markets-cycle': ['cycleHours', 'marketCycle'], '#markets-return': ['returnBy', 'marketReturn'] };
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
  // The meta starts at the market's margin (the one shown in its row); the sale and the trade back
  // are then calculated from it. A market that lost its margin keeps your own meta.
  const margin = m.order?.margin ?? m.margin;
  Object.assign(flip, { field: 'buyAmount', buyAmount: b.amount, buyQty: b.qty, buyCurrency: m.buy, sellAmount: s.amount, sellQty: s.qty, sellCurrency: m.sell, backGive: '', backGet: '', item: { id: m.item, name: m.name },
    target: margin > 0 ? fmt2(margin * 100) : savedTarget(), auto: { sell: true, back: true } });
  $('#book').innerHTML = BOOK_HINT; // a read from F2 was of another moment, maybe another item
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
  renderMarketFields();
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
  const held = heldNow();
  $('#markets-note').textContent = (held ? `Só o que cabe no que você tem (${BASE_KEYS.filter(b => held[b]).map(b => `${fmt(held[b])} ${CUR[b]}`).join(' · ')}). ` : '')
    + 'Margem com ordens: vale se suas ordens executarem no preço médio. '
    + 'Pegando o que está no livro, cada conversão custa parte da faixa da hora'
    + (conv ? `: ${conv}` : '') + '.';
  if (!list.length) {
    $('#markets').replaceChildren(el('p', { className: 'empty', textContent: heldNow() ? 'Nenhum mercado com margem cabe no que você tem.' : 'Nenhum mercado com margem recorrente.' }));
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
    refreshGiro();
  };
}

function renderMarketFields() {
  $('#markets-qty').textContent = marketOpts.qty || 'auto';
  $('#markets-qty').classList.toggle('dim', !marketOpts.qty);
  const h = holdingsFor(game);
  for (const f of $$('[data-hold]')) {
    f.textContent = h[f.dataset.hold] || '—';
    f.classList.toggle('dim', !h[f.dataset.hold]);
  }
  for (const f of [$('#markets-qty'), ...$$('[data-hold]')]) f.classList.toggle('active', (f.dataset.hold ?? 'qty') === marketField);
}

// Qtd and Tenho: tapping a field opens the keypad on it, tapping it again or OK closes it. Each key re-ranks the list.
function openMarketField(field) {
  const pad = $('[data-target=markets]');
  if (!pad.hidden && marketField === field) { pad.hidden = true; window.poe.typing(false); return; }
  marketField = field;
  pad.hidden = false;
  startTyping('markets');
  renderMarketFields();
}
$('#markets-qty').onclick = () => openMarketField('qty');
for (const f of $$('[data-hold]')) f.onclick = () => openMarketField(f.dataset.hold);
$('#markets-qty-ok').onclick = () => { $('[data-target=markets]').hidden = true; window.poe.typing(false); };
function onQtyChange() {
  localStorage.setItem('marketQty', marketOpts.qty);
  refreshMarkets();
  updateFlip(); // the same Qtd sizes the lot in the Flip tab
}

let marketsSeq = 0;
let lastMarkets = []; // the list on screen: F2 picks the sell currency of a book's item from it
async function refreshMarkets() {
  if (!league) return;
  // Answers can arrive out of order while typing a quantity, so only the latest one is shown.
  const seq = ++marketsSeq;
  const res = await window.poe.markets(game, league, { ...marketOpts, qty: Number(marketOpts.qty) || 0, holdings: heldNow(), bases: basesFor(game) });
  if (seq !== marketsSeq) return;
  lastMarkets = res.list ?? [];
  renderMarkets(res);
}

// ---- Giro: buy a cheap currency low and sell it high in the same pair (src/giro.js) ----

// The pair on the calculator; prices in base per unit, as typed or read. src: where they came from.
const giro = { item: null, base: null, name: '', buy: '', sell: '', qty: '', field: 'buy', src: null, readTs: null, ref: null, maxUnits: 100000 };
const GIRO_FIELDS = ['target', 'buy', 'sell', 'qty'];
let giroList = [], giroRates = {};
// The gain wanted per round, per game: 5 ex in PoE2, 1 c in PoE1 until changed.
const giroTarget = () => JSON.parse(localStorage.getItem(`giroTarget:${game}`) ?? 'null')
  ?? (game === 'poe2' ? { amount: '5', cur: 'exalted' } : { amount: '1', cur: 'chaos' });
const saveGiroTarget = t => localStorage.setItem(`giroTarget:${game}`, JSON.stringify(t));
const activeTab = () => $('.tab.active')?.dataset.tab;
const GIRO_ERRORS = {
  'sem-diferenca': 'Compra ≥ venda: este par não dá giro agora.',
  'acima-do-teto': 'Para esse alvo o lote passaria do volume de uma hora do par. Baixe o alvo ou escolha um par com mais volume.',
  'sem-cotacao': 'Sem cotação das moedas nesta liga.',
};

function giroKey(k) {
  if (giro.field === 'target') {
    const t = giroTarget();
    saveGiroTarget({ ...t, amount: freshInput(t.amount, k, true) });
  } else {
    giro[giro.field] = freshInput(giro[giro.field], k, giro.field !== 'qty');
    if (giro.field !== 'qty') giro.src = 'typed';
  }
  updateGiro();
}

function renderGiro(res) {
  const t = giroTarget();
  for (const f of $$('[data-giro]')) {
    const k = f.dataset.giro;
    f.textContent = k === 'target' ? t.amount : k === 'qty' ? giro.qty || 'auto' : giro[k];
    f.classList.toggle('active', k === giro.field);
    if (k === 'qty') f.classList.toggle('dim', !giro.qty);
  }
  for (const b of $$('#giro-target-cur button')) b.classList.toggle('active', b.dataset.v === t.cur);
  for (const u of $$('[data-giro-unit]')) u.textContent = giro.base ? `${CUR[giro.base]} cada` : '';
  $('#giro-head').replaceChildren(giro.item
    ? el('p', {}, [el('b', { className: 'flip-name', textContent: `${giro.name} ↔ ${CUR[giro.base]}` }),
      ...(giro.ref ? [el('span', { className: 'dim small', textContent: ` · média 24h ${+giro.ref.toPrecision(3)} ${CUR[giro.base]} (referência, não é a diferença do livro)` })] : [])])
    : el('p', { className: 'dim small', textContent: 'Escolha um par na lista abaixo ou leia o livro de um par com F2.' }));
  if (res) $('#giro-result').replaceChildren(...giroResult(res));
}

// The two orders to type, or why there are none, and where the prices came from.
function giroResult({ order, targetBase, error }) {
  const where = el('p', { className: 'dim small', textContent: giro.src === 'book'
    ? `Preços do livro lido às ${hhmm(giro.readTs)} (F2).`
    : 'Preços digitados: confira no livro (F2) antes de pôr as ordens.' });
  const err = error ?? order?.error;
  if (err) return [el('p', { className: 'msg err', textContent: GIRO_ERRORS[err] ?? err }), where];
  const cur = CUR[giro.base], cls = order.profit > 0 ? 'drop' : 'loss';
  return [
    el('p', {}, [
      `Compre ${order.units} ${giro.name} por `, el('b', { textContent: `${order.pay} ${cur}` }),
      ` → venda ${order.units} por `, el('b', { textContent: `${order.get} ${cur}` }),
      ' = ', el('b', { className: cls, textContent: `${order.profit > 0 ? '+' : ''}${order.profit} ${cur}` }),
    ]),
    el('p', { className: 'dim small', textContent: `margem ${signedPct(order.margin)} · capital preso ${order.capital} ${cur}`
      + ` · alvo ${fmt2(targetBase)} ${cur}` + (order.profit < targetBase - 1e-9 ? ' · abaixo do alvo com essa Qtd' : '') }),
    where,
  ];
}

let giroSeq = 0;
async function updateGiro() {
  renderGiro();
  if (!league) return;
  const t = giroTarget();
  if (!giro.item) return $('#giro-result').replaceChildren();
  if (!(Number(giro.buy) > 0 && Number(giro.sell) > 0 && Number(t.amount) > 0)) {
    // After a read, say which top row the OCR missed (it does not read "1 : 1"): a deeper row is not the price.
    const missed = [!(Number(giro.buy) > 0) && 'compra', !(Number(giro.sell) > 0) && 'venda'].filter(Boolean);
    const text = giro.src === 'book' && missed.length
      ? `No livro lido às ${hhmm(giro.readTs)}, a primeira linha da ${missed.join(' e da ')} não foi lida (o OCR não lê taxas como "1 : 1"). Digite ${missed.length > 1 ? 'as duas' : `a ${missed[0]}`} olhando o livro ou aperte F2 de novo.`
      : 'Leia o livro deste par com F2 para ter a compra e a venda de agora (ou digite as duas).';
    return $('#giro-result').replaceChildren(el('p', { className: 'dim', textContent: text }));
  }
  const seq = ++giroSeq;
  const res = await window.poe.giro(game, league, { base: giro.base, buy: Number(giro.buy), sell: Number(giro.sell),
    target: Number(t.amount), targetCur: t.cur, qty: Number(giro.qty) || 0, maxUnits: giro.maxUnits });
  if (seq === giroSeq) renderGiro(res);
}

function openGiro(p, prices) {
  // Another pair starts with its own lot: a Qtd for Wisdom is no lot for Alchemy.
  if (p.item !== giro.item || p.base !== giro.base) giro.qty = '';
  Object.assign(giro, { item: p.item, base: p.base, name: p.name, field: 'buy', maxUnits: p.volHour ? Math.ceil(p.volHour) : 100000, ...prices });
  showTab('giro');
  updateGiro();
}

async function refreshGiro() {
  if (!league) return;
  const { lastHour, rates, list } = await window.poe.giroPairs(game, league, basesFor(game));
  giroList = list;
  giroRates = rates ?? {};
  $('#giro-status').textContent = lastHour ? `Pares das últimas 24h até ${hhmm(Date.parse(lastHour) + 3600_000)} · por volume` : 'Sem dados da GGG nesta liga ainda.';
  renderGiroPairs();
}

// The list shows the pairs of one base, or all of them; giroList keeps them all for the F2 reads.
const giroBase = () => localStorage.getItem(`giroBase:${game}`) ?? 'all';
function renderGiroPairs() {
  const bases = basesFor(game);
  const sel = bases.includes(giroBase()) ? giroBase() : 'all';
  $('#giro-base').replaceChildren(...[['all', 'Todas'], ...bases.map(b => [b, CUR[b]])].map(([v, text]) =>
    el('button', { textContent: text, className: v === sel ? 'active' : '',
      onclick: () => { localStorage.setItem(`giroBase:${game}`, v); renderGiroPairs(); } })));
  const list = sel === 'all' ? giroList : giroList.filter(p => p.base === sel);
  const p3 = x => String(+x.toPrecision(3));
  $('#giro-pairs').replaceChildren(table(['Moeda', 'Base', 'Média', 'Oscila 24h', 'Vol/h'], list.map(p => ({
    title: `${p.name} em ${CUR[p.base]}: média por hora entre ${p3(p.low)} e ${p3(p.high)} ${CUR[p.base]} na maior parte do dia`
      + ` (${p.hours} horas) · a diferença real de compra e venda vem do livro: leia com F2 · clique para abrir na calculadora`,
    // No prices from the GGG: its averages are not the spread of the book, and an order from them
    // would show a margin that is not there. The book read (F2) or your own prices fill them.
    onclick: () => openGiro(p, { buy: '', sell: '', qty: '', src: null, readTs: null, ref: p.price }),
    cells: [
      [p.name, 'name'], [CUR[p.base], 'dim'], [`${p3(p.price)} ${CUR[p.base]}`, 'num'],
      [`${p3(p.low)}–${p3(p.high)}`, 'num dim'], [Math.round(p.volHour).toLocaleString('pt-BR'), 'num'],
    ],
  }))));
}

// A book read (F2) of a pair: which side is the currency and which the base. The pair from the list
// when it is there; otherwise a currency against a base, or the cheaper of two bases.
function giroPairOf(msg) {
  const listed = giroList.find(p => (p.item === msg.want && BASES_ID[p.base] === msg.have) || (p.item === msg.have && BASES_ID[p.base] === msg.want));
  if (listed) return listed;
  const [w, h] = [BASE_KEY[msg.want], BASE_KEY[msg.have]];
  if (h && !w) return { item: msg.want, name: msg.wantName, base: h };
  if (w && !h) return { item: msg.have, name: msg.haveName, base: w };
  if (w && h && giroRates[w] && giroRates[h]) return giroRates[w] > giroRates[h] ? { item: msg.want, name: msg.wantName, base: h } : { item: msg.have, name: msg.haveName, base: w };
  return null;
}
const BASES_ID = Object.fromEntries(Object.entries(BASE_KEY).map(([id, k]) => [k, id]));

// Buy at the top of the orders, sell at the top of the offers, in base per unit (as bookQuote in src/giro.js).
function giroQuote(msg, p) {
  const top = rows => rows?.[0]?.price ?? null; // only the first row: a deeper one is not the top
  const offer = top(msg.available), order = top(msg.competing);
  if (msg.want === p.item) return { buy: order, sell: offer };
  return { buy: offer ? 1 / offer : null, sell: order ? 1 / order : null };
}

// F2 goes to the Giro only while its tab is open: on the Flip or Mercados tab a read of a cheap
// currency is a Flip read (most traded currencies are on both lists).
const giroTakes = () => activeTab() === 'giro';

function giroBook(msg) {
  showTab('giro');
  const status = $('#giro-status');
  if (msg.reading) return (status.textContent = 'Lendo o livro…');
  if (msg.error) {
    status.textContent = msg.error;
    if (msg.stale) status.append(' ', el('button', { className: 'action', textContent: 'Não é: usar esta leitura', onclick: () => window.poe.bookForce() }));
    return;
  }
  refreshMarkets(); // the read also re-prices the markets
  // The list on screen did not match the Market Ratio: likely still the previous pair's book.
  if (msg.unused) return (status.textContent = 'A lista lida não confere com o Market Ratio (talvez ainda fosse a do par anterior). Espere a lista atualizar e aperte F2 de novo.');
  const p = giroPairOf(msg);
  if (!p) return (status.textContent = 'Esta leitura não é de uma moeda contra c, ex ou div.');
  const q = giroQuote(msg, p);
  const p4 = x => (x ? String(+x.toPrecision(4)) : ''); // a read is exact: keep the digits a narrow spread needs
  const missed = [!q.buy && 'compra', !q.sell && 'venda'].filter(Boolean);
  status.textContent = `Livro lido às ${hhmm(msg.ts)}.` + (missed.length
    ? ` A primeira linha da ${missed.join(' e da ')} não foi lida: digite ${missed.length > 1 ? 'esses preços' : 'esse preço'} ou aperte F2 de novo.` : '');
  openGiro({ ...p, name: p.name ?? msg.wantName }, { buy: p4(q.buy), sell: p4(q.sell), src: 'book', readTs: msg.ts, ref: p.price ?? null });
}

$('#giro-ok').onclick = () => window.poe.typing(false);
for (const f of $$('[data-giro]')) f.onclick = () => { giro.field = f.dataset.giro; renderGiro(); startTyping('giro'); };
for (const b of $$('#giro-target-cur button')) b.onclick = () => { saveGiroTarget({ ...giroTarget(), cur: b.dataset.v }); updateGiro(); };

// ---- Refresh ----

async function refresh() {
  try {
    renderLeagues(await window.poe.leagues(game));
    if (!league) return;
    renderDrops(await window.poe.drops(game, league));
    await updateFlip(); // rates may have changed
    await refreshHistory();
    await refreshMarkets();
    await refreshGiro();
    await updateGiro();
  } catch (e) {
    $('#status').textContent = `Erro: ${e.message}`;
  }
}

resetFlip();
renderFlip();
renderGames();
refresh();
setInterval(refresh, REFRESH_MS);

// ⟳ in the title bar: main quits and starts again (picks up code changes).
$('#restart').onclick = () => { $('#restart').disabled = true; window.poe.restart(); };
