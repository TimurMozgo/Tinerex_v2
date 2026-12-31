const ORDERS='TinerEX Заявки', DRAFTS='TinerEX Черновики';
export function summarizeSales(rows,days=0,now=Date.now(),excludedCodes=[]) {
  const excluded=new Set(excludedCodes.map(String));
  const byCode=new Map();
  for(const {collection,data} of rows) {
    const row=JSON.parse(data),code=String(row[0]||'');
    if(!code||excluded.has(code)||byCode.has(code))continue;
    byCode.set(code,{collection,row});
  }
  const items=[...byCode.values()].filter(({row})=>{
    const completed=Date.parse(String(row[15]||row[14]||''));
    return row[11]==='completed'&&Number.isFinite(completed)&&(!days||completed>=now-days*86400000)&&completed<=now;
  }).map(({row})=>row);
  const products=new Map(),customers=new Set();let totalKopecks=0;
  for(const row of items) {
    const amount=Math.round(Number(row[7])*100);
    if(!Number.isSafeInteger(amount)||amount<0)continue;
    totalKopecks+=amount;customers.add(String(row[2]));
    const asset=String(row[5]||'Другое').toUpperCase();
    const current=products.get(asset)||{asset,count:0,kopecks:0};current.count++;current.kopecks+=amount;products.set(asset,current);
  }
  const groups=[...products.values()].sort((a,b)=>b.count-a.count||b.kopecks-a.kopecks||a.asset.localeCompare(b.asset));
  return {days,completed_orders:items.length,total_uah:totalKopecks/100,customers:customers.size,average_uah:items.length?Math.round(totalKopecks/items.length)/100:0,products:groups.map(({asset,count,kopecks})=>({asset,count,uah:kopecks/100})),top_product:groups[0]?.asset||null};
}
export async function salesStats(env,days=0) {
  if(env.DATA_BACKEND!=='d1'||!env.DB)throw Error('Статистика продаж доступна только в D1.');
  if(![0,1,7,30].includes(days))throw Error('Неверный период статистики.');
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const [result,exclusions]=await db.batch([
    db.prepare('SELECT collection,data FROM d1_records WHERE collection IN (?,?) AND position>1 ORDER BY CASE collection WHEN ? THEN 0 ELSE 1 END,position').bind(ORDERS,DRAFTS,ORDERS),
    db.prepare('SELECT code FROM d1_sales_exclusions')
  ]);
  return summarizeSales(result.results,days,Date.now(),exclusions.results.map(row=>row.code));
}
