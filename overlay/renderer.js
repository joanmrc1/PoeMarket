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

for (const key of $$('.keypad button:not(#submit)')) {
  key.onclick = () => {
    const k = key.dataset.k ?? key.textContent;
    let v = form[form.field];
    if (k === 'back') v = v.slice(0, -1);
    else if (k === 'clear') v = '';
    else if (k === '.') { if (form.field === 'price' && !v.includes('.')) v = (v || '0') + '.'; }
    else if (v.length < 9) v = v === '0' ? k : v + k;
    form[form.field] = v;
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
  } catch (e) {
    $('#status').textContent = `Erro: ${e.message}`;
  }
}

renderForm();
renderGames();
refresh();
setInterval(refresh, REFRESH_MS);
