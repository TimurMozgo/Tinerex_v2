import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{askPurchaseCost} from '../cloudflare-worker/src/index.js';
import {setBuyRate,getOrderCost,ensureOrderCost,parseCostAmount,recordOrderCost} from '../cloudflare-worker/src/profit.js';
import {fixture} from './helpers/d1-fixture.js';

const baseEnv=f=>({...f.env,RUNTIME_STATE:{get:async()=>({enabled:false})},BOT_TOKEN:'123456:test-token',APPS_SCRIPT_URL:'https://script.google.com/macros/s/test/exec',APPS_SCRIPT_SECRET:'a-secret-longer-than-32-characters-for-tests',FRONTEND_ORIGIN:'https://example.test',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(64),ADMIN_IDS:'6088315974,1246079025',FRONTEND_URL:'https://example.test/'});
const hook=(env,message)=>worker.fetch(new Request('https://api.example.test/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message})}),env);
const admin=(text,reply)=>({from:{id:6088315974},chat:{id:6088315974},text,reply_to_message:reply?{text:reply}:undefined});
async function withBot(run) {
  const original=globalThis.fetch,sent=[];
  globalThis.fetch=async(input,options={})=>{
    const url=String(input);
    if(url.includes('api.telegram.org')){sent.push({method:url.split('/').at(-1),body:JSON.parse(options.body)});return new Response(JSON.stringify({ok:true,result:{message_id:1}}),{headers:{'Content-Type':'application/json'}});}
    throw new Error('unexpected '+url);
  };
  try {return await run(sent);} finally {globalThis.fetch=original;}
}

test('parseCostAmount accepts plain positive numbers with a dot or comma',()=>{
  assert.equal(parseCostAmount('1.50'),1.5);assert.equal(parseCostAmount(' 12,5 '),12.5);assert.equal(parseCostAmount('7'),7);
  for(const bad of ['0','-1','abc','1.2.3','','1e3','99999999','1.1234567'])assert.equal(parseCostAmount(bad),null);
});

test('after approval the admin is asked for the Stars and GRAM purchase, USDT is not asked',async()=>{
  const f=fixture(),env=baseEnv(f);
  await withBot(async sent=>{
    await askPurchaseCost(env,{public_code:'111111',asset:'STARS',uah_amount:99,crypto_amount:107,created_at:'2027-01-02T10:00:00Z'},'6088315974');
    await askPurchaseCost(env,{public_code:'222222',asset:'GRAM',uah_amount:200,crypto_amount:12.5,created_at:'2027-01-02T10:00:00Z'},'6088315974');
    await askPurchaseCost(env,{public_code:'333333',asset:'USDT',uah_amount:200,crypto_amount:4,created_at:'2027-01-02T10:00:00Z'},'6088315974');
    assert.equal(sent.length,2);
    assert.match(sent[0].body.text,/^Закупка Stars по заявке #111111 \(107 ⭐\)\nУкажите, сколько USDT было потрачено на покупку Stars\./);
    assert.match(sent[1].body.text,/^Закупка GRAM по заявке #222222 \(12.5 GRAM\)\nУкажите, сколько GRAM было отправлено\./);
    assert.equal(sent[0].body.reply_markup.force_reply,true);
  });
  assert.equal((await getOrderCost(f.env,'111111')).costUsd,null);
  assert.equal(await getOrderCost(f.env,'333333'),null);
});

test('the admin reply stores the real Stars cost and reports the cost in UAH',async()=>{
  const f=fixture(),env=baseEnv(f);
  await setBuyRate(f.env,'44',1,1000);
  await recordOrderCost(f.env,{code:'111111',asset:'STARS',uah:99,costUsd:1.3},5000);
  await withBot(async sent=>{
    const prompt='Закупка Stars по заявке #111111 (107 ⭐)\nУкажите, сколько USDT было потрачено на покупку Stars.';
    assert.equal((await hook(env,admin('abc',prompt))).status,200);
    assert.match(sent.at(-1).body.text,/Нужно число/);
    assert.equal((await getOrderCost(f.env,'111111')).costUsd,1.3);
    await hook(env,admin('1,50',prompt));
    assert.equal((await getOrderCost(f.env,'111111')).costUsd,1.5);
    assert.match(sent.at(-1).body.text,/закупка записана — 1.5 USDT\. Себестоимость ≈ 66\.00 ₴ при выручке 99 ₴/);
    await hook(env,admin('1.40',prompt));
    assert.equal((await getOrderCost(f.env,'111111')).costUsd,1.4);
  });
});

test('only admins can answer, and a missing order or rate is reported instead of failing',async()=>{
  const f=fixture(),env=baseEnv(f);
  await withBot(async sent=>{
    const prompt='Закупка Stars по заявке #444444 (50 ⭐)\nУкажите';
    await hook(env,{from:{id:111},chat:{id:111},text:'1',reply_to_message:{text:prompt}});
    assert.equal(sent.length,0);
    await hook(env,admin('1',prompt));
    assert.match(sent.at(-1).body.text,/записи о закупке нет/);
    await ensureOrderCost(f.env,{code:'444444',asset:'STARS',uah:50,createdMs:1000});
    await hook(env,admin('1',prompt));
    assert.equal((await getOrderCost(f.env,'444444')).costUsd,1);
    assert.match(sent.at(-1).body.text,/Курс закупки не задан/);
  });
});

test('a GRAM answer is converted to USD by the GRAM price and replaces the estimate',async()=>{
  const f=fixture(),env=baseEnv(f);
  await recordOrderCost(f.env,{code:'555555',asset:'GRAM',uah:200,costUsd:3},5000);
  await withBot(async sent=>{
    await hook(env,admin('12.5','Закупка GRAM по заявке #555555 (12.5 GRAM)\nУкажите, сколько GRAM было отправлено.'));
    const cost=(await getOrderCost(f.env,'555555')).costUsd;
    assert.ok(cost>0&&cost!==3);
    assert.match(sent.at(-1).body.text,/закупка записана — 12\.5 GRAM ≈ \d+\.\d\d USDT/);
  });
});
