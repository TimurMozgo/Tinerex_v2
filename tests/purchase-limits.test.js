import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseLimits,savePurchaseLimits,checkPurchaseLimit,defaultPurchaseLimits} from '../cloudflare-worker/src/purchase-limits.js';

test('purchase limits persist for each asset and enforce UAH and coin boundaries',async()=>{
  const rows=new Map();
  const db={withSession(){return this;},prepare(sql){return {
    bind(...values){this.values=values;return this;},
    async all(){return {results:[...rows.values()]};},
    async run(){if(sql.startsWith('INSERT')){const [asset,min_uah,max_uah,min_coin,max_coin]=this.values;rows.set(asset,{asset,min_uah,max_uah,min_coin,max_coin});}return {};}
  };}};
  const env={DATA_BACKEND:'d1',DB:db};
  assert.deepEqual(await purchaseLimits(env),defaultPurchaseLimits);
  await savePurchaseLimits(env,'GRAM','200','500','2','5');
  const limits=await purchaseLimits(env);
  assert.deepEqual(limits.GRAM,{min:200,max:500,minCoin:2,maxCoin:5});
  assert.deepEqual(limits.USDT,defaultPurchaseLimits.USDT);
  for(const [uah,coins] of [[200,2],[500,5]]) assert.doesNotThrow(()=>checkPurchaseLimit('GRAM',uah,coins,limits));
  for(const [uah,coins] of [[199,2],[501,3],[300,1],[300,6]]) assert.throws(()=>checkPurchaseLimit('GRAM',uah,coins,limits));
  await assert.rejects(savePurchaseLimits(env,'GRAM','500','200','2','5'));
  await assert.rejects(savePurchaseLimits(env,'GRAM','200','500','0.000000001','5'));
  await assert.rejects(savePurchaseLimits(env,'DOGS','200','500','2','5'));
});
