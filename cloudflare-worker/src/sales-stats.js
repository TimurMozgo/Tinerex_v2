const ORDERS='TinerEX Заявки', DRAFTS='TinerEX Черновики';
const TZ='Europe/Kyiv',HOUR=3600000,DAY=86400000;
const dayKey=ms=>new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit'}).format(ms);
const hourLabel=ms=>new Intl.DateTimeFormat('ru-RU',{timeZone:TZ,hour:'2-digit',minute:'2-digit',hour12:false}).format(ms);
// Volume over time: hourly for the last 24 hours, daily for 7/30 days, daily or weekly for all time.
function volumeSeries(rows,days,now) {
  const done=rows.map(row=>({user:String(row[2]),at:Date.parse(String(row[15]||row[14]||'')),kopecks:Math.round(Number(row[7])*100)})).filter(item=>Number.isFinite(item.at)&&item.at<=now&&Number.isSafeInteger(item.kopecks)&&item.kopecks>=0);
  const firstAt=new Map();
  for(const item of done)if(!firstAt.has(item.user)||item.at<firstAt.get(item.user))firstAt.set(item.user,item.at);
  const isFirst=item=>firstAt.get(item.user)===item.at;
  const buckets=[];
  if(days===1) {
    const start=now-24*HOUR;
    for(let i=0;i<24;i++)buckets.push({label:hourLabel(start+i*HOUR),from:start+i*HOUR,to:start+(i+1)*HOUR,kopecks:0,count:0,users:new Set(),fresh:new Set()});
    buckets[23].to=now+1;
    for(const item of done)if(item.at>=start){const bucket=buckets[Math.min(23,Math.floor((item.at-start)/HOUR))];bucket.kopecks+=item.kopecks;bucket.count++;bucket.users.add(item.user);if(isFirst(item))bucket.fresh.add(item.user);}
    return {unit:'hour',points:buckets.map(({label,kopecks,count,users,fresh})=>({label,uah:kopecks/100,count,buyers:users.size,new_buyers:fresh.size}))};
  }
  const byDay=new Map();
  for(const item of done){const key=dayKey(item.at),entry=byDay.get(key)||{kopecks:0,count:0,users:new Set(),fresh:new Set()};entry.kopecks+=item.kopecks;entry.count++;entry.users.add(item.user);if(isFirst(item))entry.fresh.add(item.user);byDay.set(key,entry);}
  const today=dayKey(now);
  let span=days;
  if(!span) {
    const first=done.length?Math.min(...done.map(item=>item.at)):now;
    span=Math.max(1,Math.round((Date.parse(today)-Date.parse(dayKey(first)))/DAY)+1);
  }
  const dates=[];
  for(let i=span-1;i>=0;i--)dates.push(dayKey(Date.parse(today+'T12:00:00Z')-i*DAY));
  if(!days&&span>120) {
    const points=[];
    for(let i=0;i<dates.length;i+=7) {
      const chunk=dates.slice(i,i+7);let kopecks=0,count=0;const users=new Set(),fresh=new Set();
      for(const date of chunk){const entry=byDay.get(date);if(entry){kopecks+=entry.kopecks;count+=entry.count;entry.users.forEach(u=>users.add(u));entry.fresh.forEach(u=>fresh.add(u));}}
      points.push({label:chunk[0],uah:kopecks/100,count,buyers:users.size,new_buyers:fresh.size});
    }
    return {unit:'week',points};
  }
  return {unit:'day',points:dates.map(date=>{const entry=byDay.get(date)||{kopecks:0,count:0,users:new Set(),fresh:new Set()};return {label:date,uah:entry.kopecks/100,count:entry.count,buyers:entry.users.size,new_buyers:entry.fresh.size};})};
}
export function summarizeSales(rows,days=0,now=Date.now(),excludedCodes=[]) {
  const excluded=new Set(excludedCodes.map(String));
  const byCode=new Map();
  for(const {collection,data} of rows) {
    const row=JSON.parse(data),code=String(row[0]||'');
    if(!code||excluded.has(code)||byCode.has(code))continue;
    byCode.set(code,{collection,row});
  }
  const completedAll=[...byCode.values()].filter(({row})=>row[11]==='completed').map(({row})=>({user:String(row[2]),at:Date.parse(String(row[15]||row[14]||''))})).filter(item=>Number.isFinite(item.at)&&item.at<=now);
  const firstEver=new Map();for(const item of completedAll)if(!firstEver.has(item.user)||item.at<firstEver.get(item.user))firstEver.set(item.user,item.at);
  const items=[...byCode.values()].filter(({row})=>{
    const completed=Date.parse(String(row[15]||row[14]||''));
    return row[11]==='completed'&&Number.isFinite(completed)&&(!days||completed>=now-days*86400000)&&completed<=now;
  }).map(({row})=>row);
  const series=volumeSeries([...byCode.values()].filter(({row})=>row[11]==='completed').map(({row})=>row),days,now);
  const products=new Map(),customers=new Set();let totalKopecks=0;
  for(const row of items) {
    const amount=Math.round(Number(row[7])*100);
    if(!Number.isSafeInteger(amount)||amount<0)continue;
    totalKopecks+=amount;customers.add(String(row[2]));
    const asset=String(row[5]||'Другое').toUpperCase();
    const current=products.get(asset)||{asset,count:0,kopecks:0};current.count++;current.kopecks+=amount;products.set(asset,current);
  }
  const groups=[...products.values()].sort((a,b)=>b.count-a.count||b.kopecks-a.kopecks||a.asset.localeCompare(b.asset));
  return {days,completed_orders:items.length,total_uah:totalKopecks/100,customers:customers.size,average_uah:items.length?Math.round(totalKopecks/items.length)/100:0,products:groups.map(({asset,count,kopecks})=>({asset,count,uah:kopecks/100})),top_product:groups[0]?.asset||null,new_customers:[...customers].filter(user=>firstEver.has(user)&&(!days||firstEver.get(user)>=now-days*86400000)).length,series};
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
