import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../cloudflare-worker/src/index.js';
import {setBuyRate,buyRateHistory,rateAt,validBuyRate,recordOrderCost} from '../cloudflare-worker/src/profit.js';
import {summarizeSales} from '../cloudflare-worker/src/sales-stats.js';
import {fixture} from './helpers/d1-fixture.js';

const row=(code,user,asset,uah,created,cashbackTenths=0)=>{const v=Array(20).fill('');v[0]=code;v[2]=user;v[5]=asset;v[7]=uah;v[11]='completed';v[14]=created;v[15]=created;v[16]=cashbackTenths;return {collection:'TinerEX Заявки',data:JSON.stringify(v)};};

test('buy rate history picks the rate valid at the moment and validates input',async()=>{
  const f=fixture();
  assert.deepEqual(await buyRateHistory(f.env),[]);
  await setBuyRate(f.env,'42',1,1000);await setBuyRate(f.env,'44.5',1,5000);
  const history=await buyRateHistory(f.env);
  assert.deepEqual(history,[{from:1000,rate:42},{from:5000,rate:44.5}]);
  assert.equal(rateAt(history,999),null);assert.equal(rateAt(history,1000),42);assert.equal(rateAt(history,4999),42);assert.equal(rateAt(history,9999),44.5);
  for (const bad of ['0','abc','1001','42.123','']) assert.equal(validBuyRate(bad),false);
  await assert.rejects(setBuyRate(f.env,'abc',1));
});

test('profit = paid − USD cost × buy rate at creation − cashback; unknown orders are counted apart',async()=>{
  const now=Date.parse('2026-12-28T12:00:00Z'),at=Date.parse('2026-12-28T10:00:00Z');
  const records=[row('100001','1','STARS',1149.07,'2026-12-28T10:30:00Z',2298),row('100002','2','USDT',520,'2026-12-28T09:00:00Z',0),row('100003','3','STARS',100,'2026-12-28T08:00:00Z',0)];
  const costs={map:new Map([['100001',{costUsd:22.04,createdMs:at}],['100002',{costUsd:10,createdMs:at}]]),rates:[{from:at-1000,rate:42}]};
  const stats=summarizeSales(records,1,now,[],costs);
  // 1149.07 − 22.04×42 (925.68) − 22.98 = 200.41 ; 520 − 420 − 0 = 100
  assert.equal(stats.profit_known_orders,2);assert.equal(stats.profit_unknown_orders,1);
  assert.equal(stats.cost_uah,1345.68);assert.equal(stats.profit_uah,300.41);
  assert.equal(stats.series.points.reduce((sum,p)=>sum+p.profit,0).toFixed(2),'300.41');
  const noRates=summarizeSales(records,1,now,[],{map:costs.map,rates:[]});assert.equal(noRates.profit_known_orders,0);
  assert.equal(summarizeSales(records,1,now).profit_known_orders,0);
});

test('a loss shows as negative profit',()=>{
  const at=Date.parse('2026-12-28T10:00:00Z'),now=Date.parse('2026-12-28T12:00:00Z');
  const stats=summarizeSales([row('200001','1','STARS',583,'2026-12-28T10:30:00Z',1166)],1,now,[],{map:new Map([['200001',{costUsd:22.04,createdMs:at}]]),rates:[{from:0,rate:42}]});
  assert.equal(stats.profit_uah,583-925.68-11.66);
});

test('creating an order records its USD cost without touching the order',async()=>{
  const f=fixture();
  const base={RUNTIME_STATE:{get:async()=>({enabled:false})},APPS_SCRIPT_URL:'https://script.google.com/macros/s/t/exec',APPS_SCRIPT_SECRET:'a-secret-longer-than-32-characters-for-tests',BOT_TOKEN:'123456:test-token',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(64),FRONTEND_ORIGIN:'https://timurmozgo.github.io',FRONTEND_URL:'https://timurmozgo.github.io/Tinerex_v2/',ADMIN_IDS:'6088315974',BOT_USERNAME:'TinerEXBot'};
  const env={...base,...f.env};
  await f.call('admin_setting',{adminId:6088315974,key:'MY_BANK_CARD',value:'4441111111111111'});
  await f.call('admin_setting',{adminId:6088315974,key:'USD_UAH_RATE',value:'60'});
  const initData=id=>{const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'C',username:'c_user'})});const check=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');const secret=crypto.createHmac('sha256','WebAppData').update(base.BOT_TOKEN).digest();p.set('hash',crypto.createHmac('sha256',secret).update(check).digest('hex'));return p.toString();};
  const call=(path,body)=>worker.fetch(new Request(`https://x.workers.dev${path}`,{method:'POST',headers:{Origin:base.FRONTEND_ORIGIN,'X-Telegram-Init-Data':initData(555)},body:JSON.stringify(body)}),env);
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(JSON.stringify({}),{status:500});
  try {
    const res=await call('/api/orders',{requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'USDT',network:'TRC20',recipient:'T'+'A'.repeat(33),uahAmount:600,expectedCryptoAmount:10,quoteMode:'uah'});
    const body=await res.json();
    assert.equal(res.status,200,JSON.stringify(body));
    const code=body.order.public_code;
    const saved=f.sqlite.prepare('SELECT * FROM order_costs WHERE code=?').get(code);
    assert.equal(saved.asset,'USDT');assert.equal(saved.cost_usd,10);assert.equal(saved.uah,600);
    // a replay of the same request does not duplicate or change the record
    const again=await call('/api/orders',{requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'USDT',network:'TRC20',recipient:'T'+'A'.repeat(33),uahAmount:600,expectedCryptoAmount:10,quoteMode:'uah'});
    assert.equal(again.status,200);assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM order_costs').get().n,1);
    // admin saves the buy rate through the API; non-admins cannot
    const set=await worker.fetch(new Request('https://x.workers.dev/api/admin/buy-rate',{method:'POST',headers:{Origin:base.FRONTEND_ORIGIN,'X-Telegram-Init-Data':initData(6088315974)},body:JSON.stringify({rate:'42'})}),env);
    assert.equal((await set.json()).rate,42);
    assert.equal((await call('/api/admin/buy-rate',{rate:'42'})).status,403);
  } finally {globalThis.fetch=original;}
});
