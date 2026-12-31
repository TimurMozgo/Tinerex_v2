import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../cloudflare-worker/src/index.js';
import {fixture} from './helpers/d1-fixture.js';

const base={APPS_SCRIPT_URL:'https://script.google.com/macros/s/test/exec',APPS_SCRIPT_SECRET:'a-secret-longer-than-32-characters-for-tests',RUNTIME_STATE:{get:async()=>({enabled:false})},BOT_TOKEN:'123456:test-token',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(64),FRONTEND_ORIGIN:'https://timurmozgo.github.io',FRONTEND_URL:'https://timurmozgo.github.io/Tinerex_v2/',ADMIN_IDS:'6088315974',BOT_USERNAME:'TinerEXBot'};
function initData(id) {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'T',username:'t_user'})});
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');
  const secret=crypto.createHmac('sha256','WebAppData').update(base.BOT_TOKEN).digest();
  params.set('hash',crypto.createHmac('sha256',secret).update(check).digest('hex'));
  return params.toString();
}
const call=(env,path,{method='GET',body,id=6088315974}={})=>worker.fetch(new Request(`https://x.workers.dev${path}`,{method,headers:{Origin:base.FRONTEND_ORIGIN,'X-Telegram-Init-Data':initData(id)},body:body&&JSON.stringify(body)}),env);

test('promo prices Stars and GRAM in UAH without touching the dollar rate',async()=>{
  const f=fixture(),env={...base,...f.env};
  const original=globalThis.fetch;
  globalThis.fetch=async input=>{
    const url=String(input);
    if (url.includes('api.bybit.com')) return new Response(JSON.stringify({retCode:0,result:{category:'spot',list:[{symbol:'GRAMUSDT',ask1Price:'0.9'}]}}));
    throw new Error('Unexpected URL '+url);
  };
  try {
    await f.call('admin_setting',{key:'USD_UAH_RATE',value:'52',adminId:6088315974}).catch(()=>{});
    const before=await (await call(env,'/api/crypto/rates')).json();
    const rate=before.usdUahRate;
    const gramNormal=await (await call(env,'/api/crypto/quote?asset=GRAM&uah=500')).json();

    // typo guard: far below normal needs confirmation, nothing is saved
    const guardRes=await call(env,'/api/admin/promo',{method:'POST',body:{asset:'GRAM',enabled:true,priceUah:'5',minutes:60}});
    const guard=await guardRes.json();
    assert.equal(guard.needsConfirm,true,guardRes.status+' '+JSON.stringify(guard));
    assert.deepEqual((await (await call(env,'/api/admin/settings')).json()).promo,{});

    const saved=await (await call(env,'/api/admin/promo',{method:'POST',body:{asset:'GRAM',enabled:true,priceUah:'40',minutes:60}})).json();
    assert.equal(saved.enabled,true,JSON.stringify(saved));
    const gram=await (await call(env,'/api/crypto/quote?asset=GRAM&uah=500')).json();
    assert.equal(gram.cryptoAmount,12.5);
    assert.ok(gram.cryptoAmount!==gramNormal.cryptoAmount);
    const gramBack=await (await call(env,'/api/crypto/quote?asset=GRAM&crypto=12.5')).json();
    assert.equal(gramBack.uahAmount,500);

    // USDT is unaffected by the GRAM promo
    const usdt=await (await call(env,'/api/crypto/quote?asset=USDT&uah=520')).json();
    assert.equal(usdt.cryptoAmount,Math.floor(520/rate*1e8)/1e8);

    // Stars promo: Fragment is never contacted (any call would throw above)
    await call(env,'/api/admin/promo',{method:'POST',body:{asset:'STARS',enabled:true,priceUah:'0.62',minutes:60}});
    const stars=await (await call(env,'/api/stars/quote?stars=1000')).json();
    assert.deepEqual([stars.uahAmount,stars.stars],[623,1000]);
    const byUah=await (await call(env,'/api/stars/quote?uah=623')).json();
    assert.equal(byUah.stars,1000);
    const rates=await (await call(env,'/api/rates')).json();
    assert.equal(rates.usdUahRate,rate);
    assert.equal(rates.sellUsdUah,rate);
    assert.equal(rates.promo.STARS.priceUah,0.62);
    assert.equal(rates.promo.GRAM.priceUah,40);

    // switching off returns GRAM to the exchange price
    await call(env,'/api/admin/promo',{method:'POST',body:{asset:'GRAM',enabled:false}});
    const off=await (await call(env,'/api/crypto/quote?asset=GRAM&uah=500')).json();
    assert.equal(off.cryptoAmount,gramNormal.cryptoAmount);
    assert.equal((await call(env,'/api/admin/promo',{method:'POST',id:123,body:{asset:"GRAM",enabled:false}})).status,403);
  } finally {globalThis.fetch=original;}
});
