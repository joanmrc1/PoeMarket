// Buys and sells typed by the user, and the profit per item (weighted average cost).

function tradesOf(db, game, league, item_id) {
  const sql = `SELECT * FROM trades WHERE game = :game AND league = :league ${item_id ? 'AND item_id = :item_id' : ''} ORDER BY id`;
  return db.prepare(sql).all(item_id ? { game, league, item_id } : { game, league });
}

// Walk the trades in order: a buy moves the average cost, a sell realizes (price - avg) per unit.
export function computePositions(trades) {
  const byItem = new Map();
  for (const t of trades) {
    const p = byItem.get(t.item_id) ?? { item_id: t.item_id, item_name: t.item_name, stock: 0, avg_cost_div: 0, realized_div: 0 };
    if (t.side === 'buy') {
      p.avg_cost_div = (p.stock * p.avg_cost_div + t.qty * t.price_div) / (p.stock + t.qty);
      p.stock += t.qty;
    } else {
      p.realized_div += t.qty * (t.price_div - p.avg_cost_div);
      p.stock -= t.qty;
      if (p.stock === 0) p.avg_cost_div = 0;
    }
    byItem.set(t.item_id, p);
  }
  return [...byItem.values()];
}

export function positions(db, league, game = 'poe2') {
  return computePositions(tradesOf(db, game, league));
}

export function recordTrade(db, { game = 'poe2', league, item_id, item_name, side, qty, price, currency, chaos_per_div, ts = new Date().toISOString() }) {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantidade deve ser um inteiro maior que zero');
  if (!(price > 0)) throw new Error('Preço deve ser maior que zero');
  if (!(chaos_per_div > 0)) throw new Error('Cotação chaos/divine desconhecida');
  const price_div = currency === 'divine' ? price : price / chaos_per_div;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (side === 'sell') {
      const stock = computePositions(tradesOf(db, game, league, item_id))[0]?.stock ?? 0;
      if (qty > stock) throw new Error(`Venda de ${qty} maior que o estoque (${stock})`);
    }
    db.prepare(`
      INSERT INTO trades (game, ts, league, item_id, item_name, side, qty, price, currency, chaos_per_div, price_div)
      VALUES (:game, :ts, :league, :item_id, :item_name, :side, :qty, :price, :currency, :chaos_per_div, :price_div)
    `).run({ game, ts, league, item_id, item_name: item_name ?? null, side, qty, price, currency, chaos_per_div, price_div });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
