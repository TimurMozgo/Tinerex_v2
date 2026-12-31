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
