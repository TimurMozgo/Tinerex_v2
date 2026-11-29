import { db, setting } from './db.js';

export const assets = ['USDT', 'DOGS', 'GRAM', 'TRUMP', 'DASH'];
export const starsUsdtPerStar = 0.018; // 1.8 USDT per 100 Stars.
export const tinerexPerUah = 10;
export function cashbackTinerexTenths(uahAmount, percent) {
  return Math.round(Math.round(uahAmount * 100) * percent / 100);
}
const defaultCashback = Number(process.env.CASHBACK_PERCENT ?? 2);
if (!Number.isFinite(defaultCashback) || defaultCashback < 0 || defaultCashback >= 50) throw new Error('Invalid CASHBACK_PERCENT');

function savedPrice(asset) {
  return db.prepare('SELECT usd_price,updated_at FROM asset_prices WHERE asset=?').get(asset);
}
function savePrice(asset, price) {
  db.prepare(`INSERT INTO asset_prices(asset,usd_price,updated_at) VALUES (?,?,datetime('now'))
    ON CONFLICT(asset) DO UPDATE SET usd_price=excluded.usd_price,updated_at=excluded.updated_at`).run(asset, price);
}
const priceFreshMs = 10 * 60 * 1000;
function cachedQuote(asset) {
  const row = savedPrice(asset);
  if (!row) return null;
  const fresh = Date.now() - Date.parse(`${row.updated_at.replace(' ', 'T')}Z`) <= priceFreshMs;
  return { ...row, source: 'Binance ask', stale: !fresh };
}
export function quote() {
  const usdUahRate = setting('usd_uah_rate', process.env.USD_UAH_RATE || 60);
  const cashbackPercent = setting('cashback_percent', defaultCashback);
  if (!Number.isFinite(usdUahRate) || usdUahRate <= 0 || !Number.isFinite(cashbackPercent) || cashbackPercent < 0 || cashbackPercent >= 50) throw new Error('Invalid pricing settings');
  const sellUsdUah = usdUahRate;
  const prices = { USDT: { usd_price: 1, updated_at: null, source: 'fixed', stale: false } };
  for (const asset of ['DOGS', 'TRUMP', 'DASH']) prices[asset] = cachedQuote(asset);
  prices.GRAM = cachedQuote('GRAM');
  return { usdUahRate, sellUsdUah, cashbackPercent, prices, starsUsdtPerStar, tinerexPerUah };
}
export function calculateStarsFromUah(uahAmount) {
  if (!Number.isFinite(uahAmount) || uahAmount <= 0 || uahAmount > 10000000) throw new Error('Invalid UAH amount');
  const rates = quote();
  const stars = Math.floor(uahAmount / (rates.sellUsdUah * starsUsdtPerStar));
  return { uahAmount, stars: Math.max(0, Math.min(stars, 10000000)), available: stars >= 50, cashbackTinerex: cashbackTinerexTenths(uahAmount, rates.cashbackPercent) / 10 };
}
export function calculate(asset, uahAmount) {
  if (!assets.includes(asset)) throw new Error('Unsupported asset');
  const { sellUsdUah, prices } = quote();
  const price = prices[asset]?.usd_price;
  if (!Number.isFinite(price) || price <= 0 || prices[asset]?.stale) throw new Error('Rate unavailable');
  return Math.floor(((uahAmount / sellUsdUah) / price) * 1e8) / 1e8;
}
export function calculateUah(asset, cryptoAmount) {
  if (!assets.includes(asset)) throw new Error('Unsupported asset');
  const { sellUsdUah, prices } = quote();
  const price = prices[asset]?.usd_price;
  if (!Number.isFinite(price) || price <= 0 || prices[asset]?.stale) throw new Error('Rate unavailable');
  return Math.ceil(cryptoAmount * price * sellUsdUah * 100) / 100;
}
export async function refreshPrices() {
  try {
    const pairs = ['GRAMUSDT', 'DOGSUSDT', 'TRUMPUSDT', 'DASHUSDT'];
    const url = `https://api.binance.com/api/v3/ticker/bookTicker?symbols=${encodeURIComponent(JSON.stringify(pairs))}&symbolStatus=TRADING`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid Binance response');
    for (const pair of pairs) {
      const item = rows.find(row => row.symbol === pair);
      const price = Number(item?.askPrice);
      if (Number.isFinite(price) && price > 0) savePrice(pair.slice(0, -4), price);
      else {
        db.prepare('DELETE FROM asset_prices WHERE asset=?').run(pair.slice(0, -4));
        console.warn(`${pair} is not trading; old quote removed`);
      }
    }
  } catch (error) { console.warn(`Binance book ticker unavailable; cached values will expire: ${error.message}`); }
}
