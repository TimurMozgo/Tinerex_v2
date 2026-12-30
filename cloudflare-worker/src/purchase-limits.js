export const defaultPurchaseLimits={USDT:{minCoin:0.00000001,maxCoin:10000000000},GRAM:{minCoin:0.00000001,maxCoin:10000000000}};
const copyDefaults=()=>Object.fromEntries(Object.entries(defaultPurchaseLimits).map(([asset,limits])=>[asset,{...limits}]));

export async function purchaseLimits(env) {
  const limits=copyDefaults();
  if (env.DATA_BACKEND!=='d1' || !env.DB) return limits;
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  try {
    const rows=await db.prepare('SELECT asset, min_coin, max_coin FROM purchase_limits').all();
    for (const row of rows.results || []) if (limits[row.asset] && validLimits(row.min_coin,row.max_coin)) limits[row.asset]={minCoin:Number(row.min_coin),maxCoin:Number(row.max_coin)};
  } catch(error) {
    if (!/no such table: purchase_limits/i.test(String(error.message))) throw error;
  }
  return limits;
}

export function validLimits(minCoin,maxCoin) {
  const coins=value=>(typeof value!=='string'||/^\d+(?:\.\d{1,8})?$/.test(value)) && Number.isFinite(Number(value)) && Number(value)>=0.00000001 && Number(value)<=10000000000 && Math.abs(Number(value)*1e8-Math.round(Number(value)*1e8))<1e-5;
  return coins(minCoin) && coins(maxCoin) && Number(maxCoin)>Number(minCoin);
}

export async function savePurchaseLimits(env,asset,minCoin,maxCoin) {
  if (!defaultPurchaseLimits[asset]) throw new Error('Выберите GRAM или USDT.');
  if (!validLimits(minCoin,maxCoin)) throw new Error('Проверьте лимиты: максимум должен быть больше минимума, до 8 знаков после запятой.');
  if (env.DATA_BACKEND!=='d1' || !env.DB) throw new Error('Настройки лимитов доступны после подключения D1.');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS purchase_limits (asset TEXT PRIMARY KEY, min_uah REAL NOT NULL, max_uah REAL NOT NULL, min_coin REAL NOT NULL, max_coin REAL NOT NULL)').run();
  await env.DB.prepare('INSERT INTO purchase_limits(asset,min_uah,max_uah,min_coin,max_coin) VALUES(?,0.01,10000000,?,?) ON CONFLICT(asset) DO UPDATE SET min_coin=excluded.min_coin,max_coin=excluded.max_coin').bind(asset,Number(minCoin),Number(maxCoin)).run();
  return {asset,minCoin:Number(minCoin),maxCoin:Number(maxCoin)};
}

export function checkPurchaseLimit(asset,coinAmount,limits) {
  const range=limits?.[asset];
  if (!range) return;
  if (coinAmount<range.minCoin || coinAmount>range.maxCoin) throw new Error(`Для ${asset} количество — от ${range.minCoin} до ${range.maxCoin} монет.`);
}
