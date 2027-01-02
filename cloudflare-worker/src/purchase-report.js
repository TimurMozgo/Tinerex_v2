import {loadActuals} from './profit.js';
const ORDERS='TinerEX Заявки', DRAFTS='TinerEX Черновики', TZ='Europe/Kyiv';
const dayKey=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms);
const round=(value,places)=>Math.round(value*10**places)/10**places;
const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T12:00:00Z'));

// Purchases the admin confirmed by replying to the bot, for completed orders finished between two Kyiv calendar days (inclusive).
export function buildPurchaseReport(rows,actuals,excludedCodes,from,to) {
  if (!validDay(from)||!validDay(to)) throw new Error('Укажите даты периода.');
  if (from>to) throw new Error('Дата «с» не может быть позже даты «по».');
  const excluded=new Set(excludedCodes.map(String)),seen=new Set(),items=[];let missing=0;
  for (const {data} of rows) {
    const row=JSON.parse(data),code=String(row[0]||'');
    if (!code||seen.has(code)||excluded.has(code)) continue;
    seen.add(code);
    const asset=String(row[5]||'').toUpperCase(),at=Date.parse(String(row[15]||row[14]||''));
    if (row[11]!=='completed'||asset==='USDT'||!Number.isFinite(at)) continue;
    const day=dayKey(at);
    if (day<from||day>to) continue;
    const actual=actuals.get(code);
    if (!actual) {missing++;continue;}
    const qty=actual.qty>0?actual.qty:Number(row[8]);
    items.push({code,asset,quantity:qty,usdt:round(actual.usd,4),unit_usdt:qty>0?round(actual.usd/qty,4):null,date:day,at});
  }
  items.sort((a,b)=>a.at-b.at||a.code.localeCompare(b.code));
  const byAsset=new Map();
  for (const item of items) {
    const entry=byAsset.get(item.asset)||{asset:item.asset,quantity:0,usdt:0,count:0};
    entry.quantity+=item.quantity;entry.usdt+=item.usdt;entry.count++;byAsset.set(item.asset,entry);
  }
  const totals=[...byAsset.values()].sort((a,b)=>a.asset.localeCompare(b.asset)).map(entry=>({...entry,quantity:round(entry.quantity,6),usdt:round(entry.usdt,4)}));
  return {from,to,totals,items:items.map(({at,...item})=>item),without_cost:missing};
}

export async function purchaseReport(env,from,to) {
  if (env.DATA_BACKEND!=='d1'||!env.DB) throw new Error('Отчёт по закупкам доступен только в D1.');
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [result,exclusions]=await db.batch([
    db.prepare('SELECT collection,data FROM d1_records WHERE collection IN (?,?) AND position>1 ORDER BY CASE collection WHEN ? THEN 0 ELSE 1 END,position').bind(ORDERS,DRAFTS,ORDERS),
    db.prepare('SELECT code FROM d1_sales_exclusions')
  ]);
  return buildPurchaseReport(result.results,await loadActuals(db),exclusions.results.map(row=>row.code),from,to);
}
