// Manual one-off promo prices (UAH per 1 unit) for STARS and GRAM.
// A promo replaces only the unit price of its own asset. USD_UAH_RATE is never read or written here.
export const promoLimits={STARS:{min:0.01,max:1000},GRAM:{min:0.0001,max:1000000}};
const maxMinutes=1440;

export function validPromoPrice(asset,value) {
  const range=promoLimits[asset];
  if (!range || !/^\d+(?:\.\d{1,4})?$/.test(String(value).trim())) return false;
  const price=Number(value);
  return Number.isFinite(price) && price>=range.min && price<=range.max;
}

function database(env) {
  if (env.DATA_BACKEND!=='d1' || !env.DB) return null;
  return env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
}

// Active promos only: expiry is checked on the server on every read.
export async function activePromos(env,now=Date.now()) {
  const db=database(env),promos={};
  if (!db) return promos;
  try {
    const rows=await db.prepare('SELECT asset, price_uah, until_ms FROM promo_prices').all();
    for (const row of rows.results || []) {
      if (promoLimits[row.asset] && Number(row.until_ms)>now && Number(row.price_uah)>0) promos[row.asset]={priceUah:Number(row.price_uah),until:Number(row.until_ms)};
    }
  } catch(error) {
    if (!/no such table: promo_prices/i.test(String(error.message))) throw error;
  }
  return promos;
}

export async function savePromo(env,asset,input,actorId,now=Date.now()) {
  if (!promoLimits[asset]) throw new Error('Выберите Stars или GRAM.');
  if (env.DATA_BACKEND!=='d1' || !env.DB) throw new Error('Акции доступны после подключения D1.');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS promo_prices (asset TEXT PRIMARY KEY, price_uah REAL NOT NULL, until_ms INTEGER NOT NULL, updated_by TEXT, updated_at INTEGER NOT NULL)').run();
  if (input.enabled!==true) {
    await env.DB.prepare('UPDATE promo_prices SET until_ms=?, updated_by=?, updated_at=? WHERE asset=?').bind(now,String(actorId),now,asset).run();
    return {asset,enabled:false};
  }
  if (!validPromoPrice(asset,input.priceUah)) throw new Error(`Цена акции ${asset}: от ${promoLimits[asset].min} до ${promoLimits[asset].max} ₴, до 4 знаков после запятой.`);
  const minutes=Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes<1 || minutes>maxMinutes) throw new Error('Длительность акции — от 1 до 1440 минут.');
  const priceUah=Number(String(input.priceUah).trim()),until=now+minutes*60000;
  await env.DB.prepare('INSERT INTO promo_prices(asset,price_uah,until_ms,updated_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(asset) DO UPDATE SET price_uah=excluded.price_uah,until_ms=excluded.until_ms,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(asset,priceUah,until,String(actorId),now).run();
  return {asset,enabled:true,priceUah,until};
}

// Normal unit price (UAH per unit) used to warn the admin about a typo.
export function normalUnitUah(asset,rate) {
  if (asset==='STARS') return rate.starsUsdtPerStar*rate.sellUsdUah;
  const price=rate.prices?.[asset]?.usd_price;
  return price>0 ? price*rate.sellUsdUah : 0;
}

export function promoLooksTooLow(asset,priceUah,rate) {
  const normal=normalUnitUah(asset,rate);
  return normal>0 && Number(priceUah)<normal*0.7;
}
