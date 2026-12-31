import test from 'node:test';
import assert from 'node:assert/strict';
import {activePromos,savePromo,validPromoPrice,promoLooksTooLow} from '../cloudflare-worker/src/promo-prices.js';
import {fragmentQuoteStars,fragmentQuoteUah} from '../cloudflare-worker/src/fragment-stars.js';

function fakeEnv() {
  const rows=new Map();
  const db={withSession(){return this;},prepare(sql){return {
    bind(...values){this.values=values;return this;},
    async all(){return {results:[...rows.values()]};},
    async run(){
      if(sql.startsWith('INSERT')){const [asset,price_uah,until_ms,updated_by,updated_at]=this.values;rows.set(asset,{asset,price_uah,until_ms,updated_by,updated_at});}
      if(sql.startsWith('UPDATE')){const [until_ms,updated_by,updated_at,asset]=this.values;if(rows.has(asset))Object.assign(rows.get(asset),{until_ms,updated_by,updated_at});}
      return {};
    }
  };}};
  return {DATA_BACKEND:'d1',DB:db};
}

test('promo is on until its time runs out, then the server ignores it',async()=>{
  const env=fakeEnv(),now=1000000;
  assert.deepEqual(await activePromos(env,now),{});
  await savePromo(env,'STARS',{enabled:true,priceUah:'0.62',minutes:60},7,now);
  assert.deepEqual(await activePromos(env,now+3599000),{STARS:{priceUah:0.62,until:now+3600000}});
  assert.deepEqual(await activePromos(env,now+3600000),{});
});

test('assets are independent and an admin can switch one off',async()=>{
  const env=fakeEnv(),now=5000;
  await savePromo(env,'STARS',{enabled:true,priceUah:'0.62',minutes:30},1,now);
  await savePromo(env,'GRAM',{enabled:true,priceUah:'45.5',minutes:30},1,now);
  assert.deepEqual(Object.keys(await activePromos(env,now+1)).sort(),['GRAM','STARS']);
  await savePromo(env,'STARS',{enabled:false},1,now+10);
  assert.deepEqual(Object.keys(await activePromos(env,now+11)),['GRAM']);
});

test('bad prices, minutes and assets are rejected',async()=>{
  const env=fakeEnv();
  for (const priceUah of ['0','-1','abc','0.62345','1001','']) await assert.rejects(savePromo(env,'STARS',{enabled:true,priceUah,minutes:60},1));
  for (const minutes of [0,1441,1.5,'x']) await assert.rejects(savePromo(env,'STARS',{enabled:true,priceUah:'0.6',minutes},1));
  await assert.rejects(savePromo(env,'USDT',{enabled:true,priceUah:'40',minutes:60},1));
  assert.equal(validPromoPrice('GRAM','45.5'),true);
});

test('price far below normal needs confirmation',()=>{
  const rate={starsUsdtPerStar:0.014,sellUsdUah:52,prices:{}};
  assert.equal(promoLooksTooLow('STARS',0.06,rate),true);
  assert.equal(promoLooksTooLow('STARS',0.62,rate),false);
});

test('stars promo price ignores the dollar rate and Fragment, fee stays',async()=>{
  const promoRate=rate=>({sellUsdUah:rate,starsPromoUah:0.62});
  const a=await fragmentQuoteStars('1000',promoRate(52)),b=await fragmentQuoteStars('1000',promoRate(99));
  assert.deepEqual(a,{uahAmount:623,stars:1000,available:true});
  assert.deepEqual(b,a);
  await assert.rejects(fragmentQuoteStars('49',promoRate(52)));
  const byUah=await fragmentQuoteUah(623,promoRate(52));
  assert.equal(byUah.stars,1000);assert.equal(byUah.uahAmount,623);
  const small=await fragmentQuoteUah(622.99,promoRate(52));
  assert.equal(small.stars,999);assert.ok(small.uahAmount<=622.99);
  assert.equal((await fragmentQuoteUah(20,promoRate(52))).available,false);
});

test('stars limits apply to normal and promo quotes alike',async()=>{
  const rate={sellUsdUah:52,starsPromoUah:0.62,limits:{STARS:{minCoin:100,maxCoin:5000}}};
  assert.equal((await fragmentQuoteStars('100',rate)).stars,100);
  await assert.rejects(fragmentQuoteStars('99',rate),/от 100 до 5000/);
  await assert.rejects(fragmentQuoteStars('5001',rate),/от 100 до 5000/);
  assert.equal((await fragmentQuoteUah(623,rate)).stars,1000);
  assert.equal((await fragmentQuoteUah(60,rate)).available,false);
  await assert.rejects(fragmentQuoteUah(10000,rate),/Максимум — 5000/);
});
