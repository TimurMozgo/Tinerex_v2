import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dbPath = path.resolve(process.env.DB_PATH || './data/tinerex.sqlite');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
export const db = new Database(dbPath);
export const caseIds = ['daily', 'spark', 'pulse', 'legend'];
export const paidCaseIds = ['spark', 'pulse', 'legend'];
export const caseAssets = ['NIKO', 'DOGS', 'GRAM'];
const tokenScale = 1_000_000;
export function tokenUnits(value) {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value));
  if (!match) return null;
  const units = Number(match[1]) * tokenScale + Number((match[2] || '').padEnd(6, '0'));
  return Number.isSafeInteger(units) && units > 0 ? units : null;
}
export function tokenAmount(units) {
  return `${Math.floor(units / tokenScale)}.${String(units % tokenScale).padStart(6, '0')}`.replace(/\.?0+$/, '');
}
const caseMinimumDefaults = { NIKO: 1000, DOGS: 100, GRAM: 2 };
const casePrizeDefaults = {
  daily: 'NIKO:5:45,DOGS:1:40,GRAM:0.001:15',
  spark: 'NIKO:5:45,DOGS:1:40,GRAM:0.001:15',
  pulse: 'NIKO:20:40,DOGS:5:40,GRAM:0.005:20',
  legend: 'NIKO:100:35,DOGS:20:40,GRAM:0.02:25'
};
function parsePrizePool(raw) {
  if (typeof raw !== 'string') return null;
  const entries = raw.split(',').map(part => {
    const [asset, amount, weight, extra] = part.trim().split(':');
    const units = tokenUnits(amount);
    const chance = Number(weight);
    if (extra !== undefined || !caseAssets.includes(asset) || !units || !Number.isSafeInteger(chance) || chance < 1 || chance > 100) return null;
    return { asset, amount: tokenAmount(units), weight: chance };
  });
  if (entries.length !== 3 || entries.some(entry => !entry) || new Set(entries.map(entry => entry.asset)).size !== 3 || entries.reduce((total, entry) => total + entry.weight, 0) !== 100) return null;
  return entries;
}
export function casePrizePools() {
  return Object.fromEntries(caseIds.map(id => {
    const saved = db.prepare('SELECT value FROM settings WHERE key=?').get(`case_prizes_${id}`)?.value;
    const raw = saved || process.env[`CASE_PRIZES_${id.toUpperCase()}`] || casePrizeDefaults[id];
    return [id, parsePrizePool(raw) || parsePrizePool(casePrizeDefaults[id])];
  }));
}
export function setCasePrizePool(id, prizes) {
  if (!caseIds.includes(id) || !Array.isArray(prizes)) return false;
  const raw = prizes.map(item => `${item?.asset}:${item?.amount}:${item?.weight}`).join(',');
  const parsed = parsePrizePool(raw);
  if (!parsed) return false;
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`case_prizes_${id}`,parsed.map(item => `${item.asset}:${item.amount}:${item.weight}`).join(','));
  return true;
}
const caseDefaults = { spark: 50, pulse: 100, legend: 250 };
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    tg_id TEXT PRIMARY KEY,
    username TEXT,
    first_name TEXT,
    referrer_id TEXT,
    referral_balance REAL NOT NULL DEFAULT 0,
    cashback_balance_kopeks INTEGER NOT NULL DEFAULT 0,
    florcoin_balance_tenths INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS asset_prices (
    asset TEXT PRIMARY KEY,
    usd_price REAL NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_code TEXT UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(tg_id),
    asset TEXT NOT NULL,
    uah_amount REAL NOT NULL,
    crypto_amount REAL NOT NULL,
    recipient TEXT NOT NULL,
    card_number TEXT,
    network TEXT,
    status TEXT NOT NULL DEFAULT 'pending_payment',
    receipt_path TEXT,
    ref_rewarded INTEGER NOT NULL DEFAULT 0,
    cashback_kopeks INTEGER NOT NULL DEFAULT 0,
    cashback_florcoin_tenths INTEGER NOT NULL DEFAULT 0,
    cashback_rewarded INTEGER NOT NULL DEFAULT 0,
    cashback_revealed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(tg_id),
    amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting_admin',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_users_referrer ON users(referrer_id);
  CREATE TABLE IF NOT EXISTS case_state (
    user_id TEXT PRIMARY KEY REFERENCES users(tg_id),
    next_free_at INTEGER NOT NULL DEFAULT 0,
    bonus_opens INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS case_openings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(tg_id),
    request_id TEXT NOT NULL,
    prize_asset TEXT NOT NULL,
    prize_amount TEXT NOT NULL,
    box_id TEXT NOT NULL DEFAULT 'spark',
    payment_method TEXT NOT NULL DEFAULT 'free',
    florcoin_cost_tenths INTEGER NOT NULL DEFAULT 0,
    payout_address TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id,request_id)
  );
  CREATE INDEX IF NOT EXISTS idx_case_openings_user ON case_openings(user_id,id DESC);
  CREATE TABLE IF NOT EXISTS case_balances (
    user_id TEXT NOT NULL REFERENCES users(tg_id),
    asset TEXT NOT NULL CHECK(asset IN ('NIKO','DOGS','GRAM')),
    amount_units INTEGER NOT NULL DEFAULT 0 CHECK(amount_units >= 0),
    PRIMARY KEY(user_id,asset)
  );
  CREATE TABLE IF NOT EXISTS case_withdrawals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(tg_id),
    asset TEXT NOT NULL CHECK(asset IN ('NIKO','DOGS','GRAM')),
    amount_units INTEGER NOT NULL CHECK(amount_units > 0),
    payout_address TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting_admin' CHECK(status IN ('waiting_admin','delivered','rejected')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_case_withdrawals_user ON case_withdrawals(user_id,id DESC);
  CREATE TABLE IF NOT EXISTS promos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    cta TEXT NOT NULL DEFAULT 'Подробнее',
    target TEXT NOT NULL DEFAULT 'home',
    image_path TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS support_messages (
    admin_chat_id TEXT NOT NULL,
    admin_message_id INTEGER NOT NULL,
    customer_id TEXT NOT NULL,
    customer_message_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (admin_chat_id, admin_message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_support_messages_customer ON support_messages(customer_id, created_at DESC);
`);
if (db.prepare('SELECT COUNT(*) AS count FROM promos').get().count === 0) {
  const seed = db.prepare('INSERT INTO promos(title,description,cta,target,position) VALUES (?,?,?,?,?)');
  seed.run('Покупка крипты', 'Выберите актив и узнайте сумму в гривне.', 'Открыть', 'crypto', 0);
  seed.run('Ежедневный бокс', 'Откройте бесплатно и получите шанс на NIKO.', 'Открыть', 'box', 1);
  seed.run('Приглашайте друзей', 'Активный друг даёт бонусное открытие.', 'Открыть', 'account', 2);
}
if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'referral_case_awarded')) {
  db.exec('ALTER TABLE users ADD COLUMN referral_case_awarded INTEGER NOT NULL DEFAULT 0');
}
if (!db.prepare('PRAGMA table_info(orders)').all().some(column => column.name === 'network')) {
  db.exec('ALTER TABLE orders ADD COLUMN network TEXT');
}
if (!db.prepare('PRAGMA table_info(orders)').all().some(column => column.name === 'public_code')) {
  db.exec('ALTER TABLE orders ADD COLUMN public_code TEXT');
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_public_code ON orders(public_code)');
function newOrderCode() {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!db.prepare('SELECT 1 FROM orders WHERE public_code=?').get(code)) return code;
  }
  throw new Error('No available order code');
}
db.transaction(() => {
  for (const order of db.prepare('SELECT id FROM orders WHERE public_code IS NULL').all()) {
    db.prepare('UPDATE orders SET public_code=? WHERE id=?').run(newOrderCode(), order.id);
  }
})();
for (const [table,column,definition] of [
  ['users','cashback_balance_kopeks','INTEGER NOT NULL DEFAULT 0'],
  ['users','reputation',"TEXT NOT NULL DEFAULT 'neutral'"],
  ['users','admin_note',"TEXT NOT NULL DEFAULT ''"],
  ['orders','cashback_kopeks','INTEGER NOT NULL DEFAULT 0'],
  ['orders','cashback_rewarded','INTEGER NOT NULL DEFAULT 0'],
  ['orders','card_number','TEXT']
]) if (!db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
// Existing UAH cashback is converted once at 1 UAH = 10 Tinerex.
// One kopek of legacy cashback equals one tenth of a Tinerex.
for (const [table, column, legacy] of [
  ['users', 'florcoin_balance_tenths', 'cashback_balance_kopeks'],
  ['orders', 'cashback_florcoin_tenths', 'cashback_kopeks']
]) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(item => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    db.exec(`UPDATE ${table} SET ${column}=${legacy}`);
  }
}
if (!db.prepare('PRAGMA table_info(orders)').all().some(column => column.name === 'cashback_revealed')) {
  db.exec('ALTER TABLE orders ADD COLUMN cashback_revealed INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE orders SET cashback_revealed=1 WHERE status='completed'");
}
for (const [column, definition] of [
  ['box_id', "TEXT NOT NULL DEFAULT 'spark'"],
  ['payment_method', "TEXT NOT NULL DEFAULT 'free'"],
  ['florcoin_cost_tenths', 'INTEGER NOT NULL DEFAULT 0']
]) if (!db.prepare('PRAGMA table_info(case_openings)').all().some(item => item.name === column)) db.exec(`ALTER TABLE case_openings ADD COLUMN ${column} ${definition}`);
// Unclaimed prizes from the previous one-address-per-opening flow become balances once.
db.transaction(() => {
  const legacy = db.prepare("SELECT id,user_id,prize_asset,prize_amount FROM case_openings WHERE status='pending' AND payout_address IS NULL").all();
  for (const opening of legacy) {
    const units = tokenUnits(opening.prize_amount);
    if (!caseAssets.includes(opening.prize_asset) || !units) continue;
    db.prepare('INSERT INTO case_balances(user_id,asset,amount_units) VALUES (?,?,?) ON CONFLICT(user_id,asset) DO UPDATE SET amount_units=amount_units+excluded.amount_units').run(opening.user_id,opening.prize_asset,units);
    db.prepare("UPDATE case_openings SET status='credited' WHERE id=? AND status='pending' AND payout_address IS NULL").run(opening.id);
  }
})();

export function setting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? Number(row.value) : Number(fallback);
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
export function adminAvailability() {
  const until = setting('admin_online_until', 0);
  return { online: until > Date.now(), until: until > Date.now() ? until : null };
}
export function setAdminAvailability(online) {
  setSetting('admin_online_until', online ? Date.now() + 8 * 60 * 60 * 1000 : 0);
  return adminAvailability();
}
export function customerStats(userId) {
  const user = db.prepare('SELECT tg_id,username,first_name,reputation,admin_note FROM users WHERE tg_id=?').get(String(userId));
  if (!user) return null;
  const stats = db.prepare(`SELECT COUNT(*) AS total_orders,
    SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed_orders,
    COALESCE(SUM(CASE WHEN status='completed' THEN uah_amount ELSE 0 END),0) AS completed_uah,
    SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) AS rejected_orders,
    SUM(CASE WHEN status IN ('pending_payment','waiting_admin') THEN 1 ELSE 0 END) AS active_orders
    FROM orders WHERE user_id=?`).get(String(userId));
  return { ...user, ...stats };
}
export function setCustomerReputation(userId, reputation, note) {
  const changed = db.prepare('UPDATE users SET reputation=?,admin_note=? WHERE tg_id=?').run(reputation,note,String(userId));
  return changed.changes ? customerStats(userId) : null;
}
export function upsertUser(tg, startParam = '') {
  const id = String(tg.id);
  const match = /^ref_(\d+)$/.exec(startParam);
  const referrer = match && match[1] !== id && db.prepare('SELECT 1 FROM users WHERE tg_id=?').get(match[1]) ? match[1] : null;
  db.prepare(`INSERT INTO users(tg_id,username,first_name,referrer_id) VALUES (?,?,?,?)
    ON CONFLICT(tg_id) DO UPDATE SET username=excluded.username,first_name=excluded.first_name,
    referrer_id=COALESCE(users.referrer_id,excluded.referrer_id)`)
    .run(id, tg.username || null, tg.first_name || null, referrer);
  return db.prepare('SELECT * FROM users WHERE tg_id=?').get(id);
}
export function getOrder(id) {
  return db.prepare(`SELECT o.*, u.username, u.first_name, u.referrer_id FROM orders o
    JOIN users u ON u.tg_id=o.user_id WHERE o.id=?`).get(id);
}
export const createOrder = db.transaction(({ userId, asset, network, uahAmount, cryptoAmount, cashbackTenths, recipient, card }) => {
  if (db.prepare('SELECT reputation FROM users WHERE tg_id=?').get(String(userId))?.reputation === 'blocked') throw new Error('CUSTOMER_BLOCKED');
  const info = db.prepare('INSERT INTO orders(public_code,user_id,asset,network,uah_amount,crypto_amount,cashback_kopeks,cashback_florcoin_tenths,recipient,card_number) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(newOrderCode(), userId, asset, network, uahAmount, cryptoAmount, cashbackTenths, cashbackTenths, recipient, card);
  return getOrder(info.lastInsertRowid);
});
export const markPaid = db.transaction((id, userId, receiptPath) => {
  const changed = db.prepare(`UPDATE orders SET status='waiting_admin', receipt_path=?, updated_at=datetime('now')
    WHERE id=? AND user_id=? AND status='pending_payment'`).run(receiptPath, id, userId);
  return changed.changes ? getOrder(id) : null;
});
export const completeOrder = db.transaction((id, allowPending = false) => {
  const order = getOrder(id);
  if (!order || (order.status !== 'waiting_admin' && !(allowPending && order.status === 'pending_payment'))) return null;
  db.prepare("UPDATE orders SET status='completed', updated_at=datetime('now') WHERE id=?").run(id);
  if (!order.cashback_rewarded) {
    if (order.cashback_florcoin_tenths > 0) db.prepare('UPDATE users SET florcoin_balance_tenths=florcoin_balance_tenths+? WHERE tg_id=?').run(order.cashback_florcoin_tenths,order.user_id);
    db.prepare('UPDATE orders SET cashback_rewarded=1 WHERE id=?').run(id);
  }
  if (!order.ref_rewarded && order.referrer_id) {
    const first = db.prepare('UPDATE users SET referral_case_awarded=1 WHERE tg_id=? AND referral_case_awarded=0').run(order.user_id);
    if (first.changes) db.prepare(`INSERT INTO case_state(user_id,bonus_opens) VALUES (?,1)
      ON CONFLICT(user_id) DO UPDATE SET bonus_opens=bonus_opens+1`).run(order.referrer_id);
    db.prepare('UPDATE orders SET ref_rewarded=1 WHERE id=?').run(id);
  }
  return getOrder(id);
});
export function pendingCashbackRewards(userId) {
  return db.prepare(`SELECT id,public_code,cashback_florcoin_tenths FROM orders
    WHERE user_id=? AND status='completed' AND cashback_rewarded=1 AND cashback_revealed=0 AND cashback_florcoin_tenths>0
    ORDER BY id ASC LIMIT 10`).all(userId);
}
export const acknowledgeCashbackReward = db.transaction((id,userId) => {
  const result=db.prepare("UPDATE orders SET cashback_revealed=1 WHERE id=? AND user_id=? AND status='completed' AND cashback_rewarded=1 AND cashback_revealed=0").run(id,userId);
  return result.changes > 0;
});
export function caseMinimums() {
  return Object.fromEntries(caseAssets.map(asset => {
    const value = setting(`case_min_${asset}`, process.env[`CASE_MIN_${asset}`] || caseMinimumDefaults[asset]);
    const units = tokenUnits(value);
    if (!units) throw new Error(`Invalid CASE_MIN_${asset}`);
    return [asset, tokenAmount(units)];
  }));
}
export function caseStatus(userId) {
  const state = db.prepare('SELECT next_free_at,bonus_opens FROM case_state WHERE user_id=?').get(userId) || { next_free_at: 0, bonus_opens: 0 };
  const balance = db.prepare('SELECT florcoin_balance_tenths FROM users WHERE tg_id=?').get(userId)?.florcoin_balance_tenths || 0;
  const costs = {};
  for (const id of paidCaseIds) {
    const cost = setting(`case_cost_${id}`, process.env[`CASE_COST_${id.toUpperCase()}`] || caseDefaults[id]);
    if (!Number.isSafeInteger(cost) || cost <= 0 || cost > 1000000) throw new Error(`Invalid CASE_COST_${id.toUpperCase()}`);
    costs[id] = cost * 10;
  }
  const history = db.prepare('SELECT id,box_id,payment_method,florcoin_cost_tenths,prize_asset,prize_amount,payout_address,status,created_at FROM case_openings WHERE user_id=? ORDER BY id DESC LIMIT 20').all(userId);
  const balanceRows = db.prepare('SELECT asset,amount_units FROM case_balances WHERE user_id=?').all(userId);
  const prizeBalances = Object.fromEntries(caseAssets.map(asset => [asset, tokenAmount(balanceRows.find(row => row.asset === asset)?.amount_units || 0)]));
  const withdrawals = db.prepare('SELECT id,asset,amount_units,payout_address,status,created_at FROM case_withdrawals WHERE user_id=? ORDER BY id DESC LIMIT 20').all(userId)
    .map(item => ({ ...item, amount: tokenAmount(item.amount_units) }));
  return { ...state, florcoin_balance_tenths: balance, case_costs_tenths: costs, prize_balances: prizeBalances, case_minimums: caseMinimums(), withdrawals, history, server_now: Date.now() };
}
export const openCase = db.transaction((userId, requestId, boxId = 'daily') => {
  if (!caseIds.includes(boxId)) return null;
  const prior = db.prepare('SELECT id,box_id,payment_method,florcoin_cost_tenths,prize_asset,prize_amount,payout_address,status,created_at FROM case_openings WHERE user_id=? AND request_id=?').get(userId,requestId);
  if (prior) return { opening: prior, status: caseStatus(userId), replayed: true };
  const now = Date.now();
  db.prepare('INSERT OR IGNORE INTO case_state(user_id) VALUES (?)').run(userId);
  const state = db.prepare('SELECT next_free_at,bonus_opens FROM case_state WHERE user_id=?').get(userId);
  let paymentMethod = 'free', costTenths = 0;
  if (boxId === 'daily' && now >= state.next_free_at) db.prepare('UPDATE case_state SET next_free_at=? WHERE user_id=?').run(now + 86400000,userId);
  else if (boxId === 'daily' && state.bonus_opens > 0) { paymentMethod = 'referral'; db.prepare('UPDATE case_state SET bonus_opens=bonus_opens-1 WHERE user_id=?').run(userId); }
  else if (boxId === 'daily') return null;
  else {
    const cost = caseStatus(userId).case_costs_tenths[boxId];
    const debit = db.prepare('UPDATE users SET florcoin_balance_tenths=florcoin_balance_tenths-? WHERE tg_id=? AND florcoin_balance_tenths>=?').run(cost,userId,cost);
    if (!debit.changes) return null;
    paymentMethod = 'florcoin'; costTenths = cost;
  }
  const pool = casePrizePools()[boxId];
  const totalWeight = pool.reduce((total, prize) => total + prize.weight, 0);
  let ticket = crypto.randomInt(totalWeight);
  let prize = pool[pool.length - 1];
  for (const entry of pool) { ticket -= entry.weight; if (ticket < 0) { prize = entry; break; } }
  const info = db.prepare("INSERT INTO case_openings(user_id,request_id,box_id,prize_asset,prize_amount,payment_method,florcoin_cost_tenths,status) VALUES (?,?,?,?,?,?,?,'credited')").run(userId,requestId,boxId,prize.asset,prize.amount,paymentMethod,costTenths);
  db.prepare('INSERT INTO case_balances(user_id,asset,amount_units) VALUES (?,?,?) ON CONFLICT(user_id,asset) DO UPDATE SET amount_units=amount_units+excluded.amount_units').run(userId,prize.asset,tokenUnits(prize.amount));
  const opening = db.prepare('SELECT id,box_id,payment_method,florcoin_cost_tenths,prize_asset,prize_amount,payout_address,status,created_at FROM case_openings WHERE id=?').get(info.lastInsertRowid);
  return { opening, status: caseStatus(userId) };
});
export const requestCaseWithdrawal = db.transaction((userId,asset,address) => {
  if (!caseAssets.includes(asset)) return null;
  const minimum = tokenUnits(caseMinimums()[asset]);
  const row = db.prepare('SELECT amount_units FROM case_balances WHERE user_id=? AND asset=?').get(userId,asset);
  if (!row || row.amount_units < minimum) return null;
  const debit = db.prepare('UPDATE case_balances SET amount_units=amount_units-? WHERE user_id=? AND asset=? AND amount_units>=?').run(row.amount_units,userId,asset,row.amount_units);
  if (!debit.changes) return null;
  const info = db.prepare('INSERT INTO case_withdrawals(user_id,asset,amount_units,payout_address) VALUES (?,?,?,?)').run(userId,asset,row.amount_units,address);
  return db.prepare('SELECT * FROM case_withdrawals WHERE id=?').get(info.lastInsertRowid);
});
export const finishCaseWithdrawal = db.transaction((id,action) => {
  if (!['delivered','rejected'].includes(action)) return null;
  const item = db.prepare("SELECT * FROM case_withdrawals WHERE id=? AND status='waiting_admin'").get(id);
  if (!item) return null;
  db.prepare("UPDATE case_withdrawals SET status=?,updated_at=datetime('now') WHERE id=? AND status='waiting_admin'").run(action,id);
  if (action === 'rejected') db.prepare('INSERT INTO case_balances(user_id,asset,amount_units) VALUES (?,?,?) ON CONFLICT(user_id,asset) DO UPDATE SET amount_units=amount_units+excluded.amount_units').run(item.user_id,item.asset,item.amount_units);
  return { ...item, status: action };
});
export const setCaseWallet = db.transaction((id,userId,address) => {
  const changed = db.prepare("UPDATE case_openings SET payout_address=? WHERE id=? AND user_id=? AND status='pending' AND payout_address IS NULL").run(address,id,userId);
  return changed.changes ? db.prepare('SELECT * FROM case_openings WHERE id=?').get(id) : null;
});
export const rejectOrder = db.transaction((id, allowPending = false) => {
  const order = getOrder(id);
  if (!order || (order.status !== 'waiting_admin' && !(allowPending && order.status === 'pending_payment'))) return null;
  db.prepare("UPDATE orders SET status='rejected', updated_at=datetime('now') WHERE id=?").run(id);
  return getOrder(id);
});
