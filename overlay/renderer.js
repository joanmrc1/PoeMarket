const REFRESH_MS = 60_000;
const $ = sel => document.querySelector(sel);
let league = localStorage.getItem('league');

// Below 1 divine, chaos reads better (when we know the rate).
function price(div, chaosPerDiv) {
  if (div < 1 && chaosPerDiv) return `${+(div * chaosPerDiv).toPrecision(3)}c`;
  return `${+div.toPrecision(3)} div`;
}

const hhmm = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const minutesAgo = iso => Math.round((Date.now() - Date.parse(iso)) / 60_000);

function renderLeagues(list) {
  if (!list.includes(league)) league = list[0] ?? null;
  $('#leagues').replaceChildren(...list.map(name => {
    const b = document.createElement('button');
    b.textContent = name;
    b.className = 'chip' + (name === league ? ' active' : '');
    b.onclick = () => { league = name; localStorage.setItem('league', name); refresh(); };
    return b;
  }));
}

function renderDrops({ lastRun, lastTs, drops }) {
  const run = lastRun ? `Última coleta ${hhmm(lastRun)} (há ${minutesAgo(lastRun)} min)` : 'Coletor sem registro';
  $('#status').textContent = run + (lastTs ? ` · último preço novo ${hhmm(lastTs)}` : '');
  // Collector runs every 5 min; 15 min without a run means it stopped.
  $('#status').classList.toggle('stale', !lastRun || minutesAgo(lastRun) > 15);
  if (!drops.length) {
    $('#drops').replaceChildren(Object.assign(document.createElement('p'),
      { className: 'empty', textContent: 'Nenhuma queda ≥20% agora.' }));
    return;
  }
  const table = document.createElement('table');
  table.innerHTML = '<thead><tr><th>Item</th><th>Atual</th><th>Média 6h</th><th>Queda</th><th>Vol.</th></tr></thead>';
  const body = table.createTBody();
  for (const d of drops) {
    const tr = body.insertRow();
    for (const [text, cls] of [
      [d.item_name, 'name'],
      [price(d.price_div, d.chaos_per_div), 'num'],
      [price(d.avg_div, d.chaos_per_div), 'num dim'],
      [`-${d.drop_pct.toFixed(0)}%`, 'num drop'],
      [`${+d.volume_div.toPrecision(3)}`, 'num dim'],
    ]) Object.assign(tr.insertCell(), { textContent: text, className: cls });
    tr.title = d.type;
  }
  $('#drops').replaceChildren(table);
}

async function refresh() {
  try {
    renderLeagues(await window.poe.leagues());
    if (league) renderDrops(await window.poe.drops(league));
  } catch (e) {
    $('#status').textContent = `Erro: ${e.message}`;
  }
}

refresh();
setInterval(refresh, REFRESH_MS);

for (const tab of document.querySelectorAll('.tab')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t === tab);
    for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== `tab-${tab.dataset.tab}`;
  };
}
