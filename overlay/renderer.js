const REFRESH_MS = 60_000;
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
let game = localStorage.getItem('game') ?? 'poe2';
let league = localStorage.getItem(`league:${game}`);
let rate = null; // chaos per divine, latest collected

// Below 1 divine, chaos reads better (when we know the rate).
function price(div, chaosPerDiv = rate) {
  if (Math.abs(div) < 1 && chaosPerDiv) return `${+(div * chaosPerDiv).toPrecision(3)}c`;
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
    onclick: () => { league = name; localStorage.setItem(`league:${game}`, name); clearForm(); refresh(); },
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
  clearForm();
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
    title: `${d.type} · clique para registrar uma compra`,
    onclick: () => { fillForm('buy', d); showTab('trades'); },
    cells: [
      [d.item_name, 'name'],
      [price(d.price_div, d.chaos_per_div), 'num'],
      [price(d.avg_div, d.chaos_per_div), 'num dim'],
      [`-${d.drop_pct.toFixed(0)}%`, 'num drop'],
      [`${+d.volume_div.toPrecision(3)}`, 'num dim'],
    ],
  }))));
}

// ---- Trades form (no keyboard: the overlay never takes focus from the game) ----

const form = { side: 'buy', currency: 'chaos', item: null, field: 'qty', qty: '', price: '' };

function renderForm() {
  for (const b of $$('#side button')) b.classList.toggle('active', b.dataset.v === form.side);
  for (const b of $$('#currency button')) b.classList.toggle('active', b.dataset.v === form.currency);
  for (const f of $$('.field')) {
    f.textContent = form[f.dataset.field];
    f.classList.toggle('active', f.dataset.field === form.field);
  }
  $('#item').textContent = form.item?.item_name ?? 'Clique numa oportunidade ou numa linha abaixo';
  $('#item').classList.toggle('dim', !form.item);
}

function setMsg(text, ok) {
  $('#msg').textContent = text;
  $('#msg').className = 'msg ' + (ok ? 'ok' : 'err');
}

function fillForm(side, item) {
  form.side = side;
  form.item = { item_id: item.item_id, item_name: item.item_name };
  form.qty = '';
  form.field = 'qty';
  if (item.price_div) {
    const chaos = rate ?? item.chaos_per_div;
    form.currency = item.price_div < 1 && chaos ? 'chaos' : 'divine';
    form.price = String(+(form.currency === 'chaos' ? item.price_div * chaos : item.price_div).toPrecision(3));
  } else {
    form.price = '';
  }
  setMsg('', true);
  renderForm();
}

function clearForm() {
  Object.assign(form, { item: null, qty: '', price: '', field: 'qty' });
  setMsg('', true);
  renderForm();
}

for (const b of $$('#side button, #currency button')) {
  b.onclick = () => { form[b.parentElement.id] = b.dataset.v; renderForm(); };
}
for (const f of $$('.field')) f.onclick = () => { form.field = f.dataset.field; renderForm(); };

// One on-screen key applied to a field value. Decimals only where they make sense.
function keyInput(v, k, decimal) {
  if (k === 'back') return v.slice(0, -1);
  if (k === 'clear') return '';
  if (k === '.') return decimal && !v.includes('.') ? (v || '0') + '.' : v;
  if (v.length >= 9) return v;
  return v === '0' ? k : v + k;
}

// Both keypads share the keys; data-target says which form they type into.
for (const key of $$('.keypad button:not([id])')) {
  key.onclick = () => {
    const k = key.dataset.k ?? key.textContent;
    if (key.closest('.keypad').dataset.target === 'flip') {
      flip[flip.field] = keyInput(flip[flip.field], k, true);
      return updateFlip();
    }
    form[form.field] = keyInput(form[form.field], k, form.field === 'price');
    renderForm();
  };
}

$('#submit').onclick = async () => {
  if (!form.item) return setMsg('Escolha um item primeiro.');
  const trade = { game, league, ...form.item, side: form.side, qty: Number(form.qty), price: Number(form.price), currency: form.currency };
  try {
    await window.poe.record(trade);
    setMsg(`${form.side === 'buy' ? 'Compra' : 'Venda'} registrada: ${trade.qty}× ${trade.item_name} a ${trade.price} ${trade.currency}.`, true);
    form.qty = '';
    renderForm();
    refreshPositions();
  } catch (e) {
    setMsg(e.message.replace(/^Error invoking remote method '\w+': (Error: )?/, ''));
  }
};

// ---- Profit per item ----

function renderPositions(list) {
  if (!list.length) {
    $('#positions').replaceChildren(el('p', { className: 'empty', textContent: 'Nenhuma operação registrada nesta liga.' }));
    return;
  }
  const total = list.reduce((s, p) => s + p.realized_div, 0);
  $('#positions').replaceChildren(
    table(['Item', 'Estoque', 'Custo médio', 'Atual', 'Lucro'], list.map(p => ({
      title: p.stock ? 'Clique para registrar uma venda' : '',
      onclick: p.stock ? () => fillForm('sell', p) : null,
      cells: [
        [p.item_name, 'name'],
        [String(p.stock), 'num'],
        [p.stock ? price(p.avg_cost_div) : '-', 'num dim'],
        [p.price_div ? price(p.price_div) : '-', 'num dim'],
        [signed(p.realized_div), 'num ' + (p.realized_div >= 0 ? 'drop' : 'loss')],
      ],
    }))),
    el('p', { className: 'total' }, ['Lucro realizado: ', el('b', { textContent: signed(total), className: total >= 0 ? 'drop' : 'loss' })]),
  );
}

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
};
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
  const b = marketPrice(m.buyPrice), s = marketPrice(m.sellPrice);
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
  const d = m.lastMargin - m.margin;
  const text = `última hora ${signedPct(m.lastMargin)} (mediana ${signedPct(m.margin)})`;
  if (d >= TREND_POINTS) return { arrow: ' ▲', text };
  if (d <= -TREND_POINTS) return { arrow: ' ▼', text };
  return { arrow: '', text };
}

function renderMarkets({ lastHour, rates, spreads = {}, list }) {
  for (const [sel, [key]] of Object.entries(MARKET_TOGGLES)) {
    for (const b of $$(`${sel} button`)) b.classList.toggle('active', toggleValue(b.dataset.v) === marketOpts[key]);
  }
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
  $('#markets').replaceChildren(table(['Item', 'Compra', 'Vende', book ? 'C/ livro' : 'C/ ordens', 'Horas', 'Lucro/h'], list.map(m => {
    const t = trend(m);
    const spread = spreads[pairKey(m.buy, m.sell)];
    return {
      title: `${m.name} · margem ≥5% em ${m.hitHours} de ${m.hours} horas com troca nas duas moedas (de ${m.of})`
        + ` · no pior quarto das horas ${signedPct(m.lowMargin)} · ${t.text}`
        + (book ? ` · c/ ordens ${signedPct(m.orderMargin)}, menos a faixa ${CUR[m.sell]}↔${CUR[m.buy]} de ${pct(spread)}` : '')
        + ` · volume ${fmt(m.volDiv / m.of * 24)} div/dia · por ciclo: ${m.units} un. = ${fmt(m.turnoverDiv)} div`
        + ' · clique para abrir no Flip',
      onclick: () => flipFrom(m),
      cells: [
        [m.name, 'name'],
        [priceText(m.buyPrice, m.buy), 'num'],
        [priceText(m.sellPrice, m.sell), 'num'],
        [signedPct(m.margin) + t.arrow, 'num drop'],
        [`${m.hitHours}/${m.hours}`, 'num'],
        [price(m.profitHourDiv), 'num'],
      ],
    };
  })));
}

for (const [sel, [key, storeKey]] of Object.entries(MARKET_TOGGLES)) {
  for (const b of $$(`${sel} button`)) {
    b.onclick = () => { marketOpts[key] = toggleValue(b.dataset.v); localStorage.setItem(storeKey, b.dataset.v); refreshMarkets(); };
  }
}

async function refreshMarkets() {
  if (league) renderMarkets(await window.poe.markets(game, league, marketOpts));
}

// ---- Refresh ----

async function refreshPositions() {
  if (!league) return;
  const res = await window.poe.positions(game, league);
  rate = res.chaos_per_div;
  renderPositions(res.positions);
}

async function refresh() {
  try {
    renderLeagues(await window.poe.leagues(game));
    if (!league) return;
    await refreshPositions();
    renderDrops(await window.poe.drops(game, league));
    await updateFlip(); // rates may have changed
    await refreshMarkets();
  } catch (e) {
    $('#status').textContent = `Erro: ${e.message}`;
  }
}

renderForm();
resetFlip();
renderFlip();
renderGames();
refresh();
setInterval(refresh, REFRESH_MS);
