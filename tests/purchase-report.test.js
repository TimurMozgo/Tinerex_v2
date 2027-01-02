import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPurchaseReport,purchaseReport} from '../cloudflare-worker/src/purchase-report.js';
import {recordOrderCost,setOrderCostUsd,loadActuals} from '../cloudflare-worker/src/profit.js';
import {fixture} from './helpers/d1-fixture.js';

function rec(code,asset,amount,status,date){const v=Array(20).fill('');v[0]=code;v[2]='1';v[5]=asset;v[7]=100;v[8]=amount;v[11]=status;v[14]=date;v[15]=date;return {collection:'TinerEX Заявки',data:JSON.stringify(v)};}
const rows=[
  rec('100001','STARS',100,'completed','2026-12-27T10:00:00Z'),
  rec('100002','GRAM',1,'completed','2026-12-28T10:00:00Z'),
  rec('100003','STARS',900,'completed','2026-12-29T22:30:00Z'),
  rec('100004','STARS',500,'completed','2026-12-20T10:00:00Z'),
  rec('100005','STARS',50,'completed','2026-12-28T10:00:00Z'),
  rec('100006','STARS',50,'rejected','2026-12-28T10:00:00Z'),
  rec('100007','USDT',4,'completed','2026-12-28T10:00:00Z'),
  rec('100008','STARS',50,'completed','2026-12-28T11:00:00Z')
];
const actuals=new Map([['100001',{asset:'STARS',qty:null,usd:1.5}],['100002',{asset:'GRAM',qty:1.02,usd:0.675}],['100003',{asset:'STARS',qty:null,usd:21}],['100004',{asset:'STARS',qty:null,usd:7}],['100008',{asset:'STARS',qty:null,usd:0.8}]]);

test('report lists confirmed Stars/GRAM purchases in the period with totals per asset',()=>{
  const report=buildPurchaseReport(rows,actuals,['100008'],'2026-12-26','2026-12-30');
  // 100003 finished 22:30 UTC = 00:30 on the 30th in Kyiv → still inside; 100004 is before the period; 100008 is excluded as a test order
  assert.deepEqual(report.items.map(i=>[i.code,i.quantity,i.usdt,i.date]),[['100001',100,1.5,'2026-12-27'],['100002',1.02,0.675,'2026-12-28'],['100003',900,21,'2026-12-30']]);
  assert.equal(report.items[1].unit_usdt,0.6618);
  assert.deepEqual(report.totals,[{asset:'GRAM',quantity:1.02,usdt:0.675,count:1},{asset:'STARS',quantity:1000,usdt:22.5,count:2}]);
  assert.equal(report.without_cost,1);
});

test('the period is inclusive, validated and can be a single day',()=>{
  assert.deepEqual(buildPurchaseReport(rows,actuals,[],'2026-12-27','2026-12-27').items.map(i=>i.code),['100001']);
  assert.throws(()=>buildPurchaseReport(rows,actuals,[],'2026-12-30','2026-12-26'),/не может быть позже/);
  assert.throws(()=>buildPurchaseReport(rows,actuals,[],'','2026-12-26'),/Укажите даты/);
  assert.throws(()=>buildPurchaseReport(rows,actuals,[],'2026-13-40','2026-12-26'),/Укажите даты/);
});

test('the endpoint reads orders and the admin answers from D1',async()=>{
  const f=fixture();f.sqlite.prepare('INSERT INTO d1_collections(name,row_count) VALUES(?,3)').run('TinerEX Заявки');
  rows.slice(0,2).forEach((r,i)=>f.sqlite.prepare('INSERT INTO d1_records VALUES(?,?,?)').run('TinerEX Заявки',i+2,r.data));
  await recordOrderCost(f.env,{code:'100001',asset:'STARS',uah:100,costUsd:9},1);
  await recordOrderCost(f.env,{code:'100002',asset:'GRAM',uah:100,costUsd:9},1);
  assert.equal((await purchaseReport(f.env,'2026-12-26','2026-12-30')).items.length,0);
  await setOrderCostUsd(f.env,'100001',1.5,{asset:'STARS',qty:null});
  await setOrderCostUsd(f.env,'100002',0.675,{asset:'GRAM',qty:1.02});
  assert.equal((await loadActuals(f.db)).size,2);
  const report=await purchaseReport(f.env,'2026-12-26','2026-12-30');
  assert.deepEqual(report.totals.map(t=>[t.asset,t.quantity,t.usdt]),[['GRAM',1.02,0.675],['STARS',100,1.5]]);
});
