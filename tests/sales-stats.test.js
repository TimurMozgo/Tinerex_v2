import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSales,salesStats} from '../cloudflare-worker/src/sales-stats.js';
import {fixture} from './helpers/d1-fixture.js';

const now=Date.parse('2026-12-28T12:00:00Z');
function row(code,asset,uah,status,date,user='1') {
  const values=Array(20).fill('');values[0]=code;values[2]=user;values[5]=asset;values[7]=uah;values[11]=status;values[14]=date;values[15]=date;return values;
}
test('sales summary counts completed orders once and sorts popular products',()=>{
  const records=[
    {collection:'TinerEX Заявки',data:JSON.stringify(row('1','STARS',100,'completed','2026-12-27T12:00:00Z'))},
    {collection:'TinerEX Черновики',data:JSON.stringify(row('1','STARS',100,'completed','2026-12-27T12:00:00Z'))},
    {collection:'TinerEX Заявки',data:JSON.stringify(row('2','STARS',150.25,'completed','2026-12-20T12:00:00Z','2'))},
    {collection:'TinerEX Заявки',data:JSON.stringify(row('3','USDT',200,'completed','2026-12-27T12:00:00Z','1'))},
    {collection:'TinerEX Заявки',data:JSON.stringify(row('4','USDT',999,'rejected','2026-12-27T12:00:00Z'))}
  ];
  const all=summarizeSales(records,0,now);assert.equal(all.completed_orders,3);assert.equal(all.total_uah,450.25);assert.equal(all.customers,2);assert.equal(all.top_product,'STARS');assert.deepEqual(all.products.map(p=>p.count),[2,1]);
  const day=summarizeSales(records,1,Date.parse('2026-12-28T11:00:00Z'));assert.equal(day.completed_orders,2);assert.equal(day.total_uah,300);const dayLater=summarizeSales(records,1,Date.parse('2026-12-28T13:00:00Z'));assert.equal(dayLater.completed_orders,0);
  const recent=summarizeSales(records,7,now);assert.equal(recent.completed_orders,2);assert.equal(recent.total_uah,300);
});
test('sales endpoint reads D1 and rejects unsupported periods',async()=>{
  const f=fixture();f.sqlite.prepare('INSERT INTO d1_collections(name,row_count) VALUES(?,2)').run('TinerEX Заявки');
  f.sqlite.prepare('INSERT INTO d1_records VALUES(?,2,?)').run('TinerEX Заявки',JSON.stringify(row('7','STARS',55,'completed','2026-12-26T10:00:00Z')));
  const data=await salesStats(f.env,0);assert.equal(data.completed_orders,1);assert.equal(data.total_uah,55);
  f.sqlite.prepare('INSERT INTO d1_sales_exclusions(code,reason,created_at) VALUES(?,?,?)').run('7','test','2026-12-28T12:00:00Z');
  const withoutTest=await salesStats(f.env,0);assert.equal(withoutTest.completed_orders,0);assert.equal(withoutTest.total_uah,0);
  assert.equal((await salesStats(f.env,1)).days,1);
  await assert.rejects(salesStats(f.env,5),/Неверный период/);
});
test('sales series shows volume rising and falling by hour, day and week',()=>{
  const now=Date.parse('2026-12-28T12:00:00Z');
  const rec=(code,uah,date)=>({collection:'TinerEX Заявки',data:JSON.stringify(row(code,'STARS',uah,'completed',date,'1'))});
  const records=[rec('1',100,'2026-12-28T11:30:00Z'),rec('2',50,'2026-12-28T11:10:00Z'),rec('3',300,'2026-12-27T11:00:00Z'),rec('4',20,'2026-12-25T12:00:00Z'),rec('5',70,'2026-01-02T12:00:00Z')];
  const hourly=summarizeSales(records,1,now).series;
  assert.equal(hourly.unit,'hour');assert.equal(hourly.points.length,24);
  assert.equal(hourly.points.reduce((sum,p)=>sum+p.uah,0),150);assert.equal(hourly.points.at(-1).uah,150);
  const week=summarizeSales(records,7,now).series;
  assert.equal(week.unit,'day');assert.equal(week.points.length,7);
  assert.deepEqual(week.points.map(p=>p.label).slice(-1),['2026-12-28']);
  assert.equal(week.points.at(-1).uah,150);assert.equal(week.points.at(-2).uah,300);
  assert.equal(week.points.reduce((sum,p)=>sum+p.count,0),4);
  const month=summarizeSales(records,30,now).series;assert.equal(month.points.length,30);assert.equal(month.points.reduce((sum,p)=>sum+p.uah,0),470);
  const all=summarizeSales(records,0,now).series;assert.equal(all.unit,'week');assert.equal(all.points.reduce((sum,p)=>sum+p.uah,0),540);
  assert.deepEqual(summarizeSales([],7,now).series.points.map(p=>p.uah),Array(7).fill(0));
  assert.equal(hourly.points.at(-1).buyers,1);assert.equal(hourly.points.at(-1).new_buyers,0);
  assert.equal(week.points.at(-1).buyers,1);assert.equal(summarizeSales(records,7,now).new_customers,0);
  const fresh=[rec('8',60,'2026-12-28T10:00:00Z')].map(item=>({...item,data:JSON.stringify(Object.assign(JSON.parse(item.data),{2:'99'}))}));
  const withNew=summarizeSales([...records,...fresh],1,now);assert.equal(withNew.new_customers,1);assert.equal(withNew.customers,2);
  assert.equal(withNew.series.points.reduce((sum,p)=>sum+p.new_buyers,0),1);
});
