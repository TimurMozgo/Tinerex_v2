// Purchase cost tracking: the admin's buy rate for USD (history) and the USD cost of every new order.
// Profit is estimated as UAH paid − (USD cost × buy rate valid when the order was created) − cashback.
export const buyRateRange={min:1,max:1000};

function database(env) {
  if (env.DATA_BACKEND!=='d1' || !env.DB) return null;
  return env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
}
const tables=['CREATE TABLE IF NOT EXISTS buy_rates (from_ms INTEGER PRIMARY KEY, rate REAL NOT NULL, set_by TEXT)','CREATE TABLE IF NOT EXISTS order_costs (code TEXT PRIMARY KEY, asset TEXT NOT NULL, uah REAL NOT NULL, cost_usd REAL, created_ms INTEGER NOT NULL)'];
async function ensure(env) {for (const sql of tables) await env.DB.prepare(sql).run();}
const missing=error=>/no such table: (buy_rates|order_costs)/i.test(String(error?.message));

export function validBuyRate(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) return false;
  const rate=Number(String(value).trim());
  return rate>=buyRateRange.min && rate<=buyRateRange.max;
}

export async function setBuyRate(env,value,actorId,now=Date.now()) {
  if (!validBuyRate(value)) throw new Error('Курс закупки: число от 1 до 1000, до 2 знаков после запятой.');
  if (env.DATA_BACKEND!=='d1' || !env.DB) throw new Error('Закупка доступна после подключения D1.');
  await ensure(env);
  const rate=Number(String(value).trim());
  await env.DB.prepare('INSERT INTO buy_rates(from_ms,rate,set_by) VALUES(?,?,?) ON CONFLICT(from_ms) DO UPDATE SET rate=excluded.rate,set_by=excluded.set_by').bind(now,rate,String(actorId)).run();
  return {rate,from:now};
}

export async function buyRateHistory(env) {
  const db=database(env);
  if (!db) return [];
  try {
    const rows=await db.prepare('SELECT from_ms, rate FROM buy_rates ORDER BY from_ms').all();
    return (rows.results||[]).map(row=>({from:Number(row.from_ms),rate:Number(row.rate)}));
  } catch(error) {if (missing(error)) return []; throw error;}
}

// Rate valid at a moment: the latest one set before it. Unknown if none existed yet.
export function rateAt(history,ms) {
  let found=null;
  for (const item of history) {if (item.from<=ms) found=item.rate; else break;}
  return found;
}

// Never breaks order creation: a failed cost record only means "no data" for that order in the stats.
export async function recordOrderCost(env,{code,asset,uah,costUsd},now=Date.now()) {
  try {
    if (env.DATA_BACKEND!=='d1' || !env.DB || !/^\d{6}$/.test(String(code))) return false;
    await ensure(env);
    const usd=Number.isFinite(costUsd)&&costUsd>=0?costUsd:null;
    await env.DB.prepare('INSERT OR IGNORE INTO order_costs(code,asset,uah,cost_usd,created_ms) VALUES(?,?,?,?,?)').bind(String(code),String(asset),Number(uah),usd,now).run();
    return true;
  } catch(error) {console.warn('order cost not recorded',String(error.message||error).slice(0,120));return false;}
}

export async function loadCosts(db) {
  try {
    const rows=await db.prepare('SELECT code, cost_usd, created_ms FROM order_costs').all();
    return new Map((rows.results||[]).map(row=>[String(row.code),{costUsd:row.cost_usd==null?null:Number(row.cost_usd),createdMs:Number(row.created_ms)}]));
  } catch(error) {if (missing(error)) return new Map(); throw error;}
}
