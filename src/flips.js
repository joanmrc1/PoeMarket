// Flip history: the flip on the Flip tab, saved with a button (the margin and profit as computed then).
import { flipResult } from './flip.js';

const COLS = 'id, ts, game, league, item_id, item_name, buy_amount, buy_currency, buy_qty, sell_amount, sell_currency, sell_qty, back_give, back_get, margin, profit_div, profit_buy';

// flip: { game, league, item: { id, name } | null, buy, sell, back } with buy/sell/back as in flipResult.
export function saveFlip(db, { game, league, item, buy, sell, back = null }, rates, now = new Date()) {
  const r = flipResult(buy, sell, rates, back);
  if (!r) throw new Error('Preencha os preços de compra e de venda antes de registrar.');
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO flip_log (ts, game, league, item_id, item_name, buy_amount, buy_currency, buy_qty, sell_amount, sell_currency, sell_qty, back_give, back_get, margin, profit_div, profit_buy)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(now.toISOString(), game, league, item?.id ?? null, item?.name ?? null,
    buy.amount, buy.currency, buy.qty, sell.amount, sell.currency, sell.qty,
    r.traded ? back.give : null, r.traded ? back.get : null, r.margin, r.profitDiv, r.profitBuyCurrency);
  return db.prepare(`SELECT ${COLS} FROM flip_log WHERE id = ?`).get(lastInsertRowid);
}

export function listFlips(db, game, league, limit = 20) {
  return db.prepare(`SELECT ${COLS} FROM flip_log WHERE game = ? AND league = ? ORDER BY ts DESC, id DESC LIMIT ?`)
    .all(game, league, limit);
}

export function deleteFlip(db, id) {
  db.prepare('DELETE FROM flip_log WHERE id = ?').run(id);
}

// Profit in divine of the flips saved since `since` (the start of the local day).
export function dayTotalDiv(db, game, league, since) {
  return db.prepare('SELECT COALESCE(SUM(profit_div), 0) AS t FROM flip_log WHERE game = ? AND league = ? AND ts >= ?')
    .get(game, league, since.toISOString()).t;
}
