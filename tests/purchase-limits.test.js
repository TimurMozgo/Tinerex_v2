import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseLimits,savePurchaseLimits,checkPurchaseLimit,defaultPurchaseLimits} from '../cloudflare-worker/src/purchase-limits.js';

test('purchase limits persist for each asset and enforce coin boundaries only',async()=>{
  const rows=new Map();
  const db={withSession(){return this;},prepare(sql){return {
    bind(...values){this.values=values;return this;},
    async all(){return {results:[...rows.values()]};},
    async run(){if(sql.startsWith('INSERT')){const [asset,min_coin,max_coin]=this.values;rows.set(asset,{asset,min_coin,max_coin});}return {};}
  };}};
  const env={DATA_BACKEND:'d1',DB:db};
  assert.deepEqual(await purchaseLimits(env),defaultPurchaseLimits);
  await savePurchaseLimits(env,'GRAM','2','5');
  const limits=await purchaseLimits(env);
  assert.deepEqual(limits.GRAM,{minCoin:2,maxCoin:5});
  assert.deepEqual(limits.USDT,defaultPurchaseLimits.USDT);
  for(const coins of [2,5]) assert.doesNotThrow(()=>checkPurchaseLimit('GRAM',coins,limits));
  for(const coins of [1,6]) assert.throws(()=>checkPurchaseLimit('GRAM',coins,limits));
  await assert.rejects(savePurchaseLimits(env,'GRAM','5','2'));
  await assert.rejects(savePurchaseLimits(env,'GRAM','0.000000001','5'));
  await assert.rejects(savePurchaseLimits(env,'DOGS','2','5'));
});

test('stars limits are whole numbers inside Fragment bounds and cap the order size',async()=>{
  const rows=new Map();
  const db={withSession(){return this;},prepare(sql){return {
    bind(...values){this.values=values;return this;},
    async all(){return {results:[...rows.values()]};},
    async run(){if(sql.startsWith('INSERT')){const [asset,min_coin,max_coin]=this.values;rows.set(asset,{asset,min_coin,max_coin});}return {};}
  };}};
  const env={DATA_BACKEND:'d1',DB:db};
  assert.deepEqual((await purchaseLimits(env)).STARS,{minCoin:50,maxCoin:10000000});
  await savePurchaseLimits(env,'STARS','100','5000');
  const limits=await purchaseLimits(env);
  assert.deepEqual(limits.STARS,{minCoin:100,maxCoin:5000});
  assert.doesNotThrow(()=>checkPurchaseLimit('STARS',100,limits));
  assert.doesNotThrow(()=>checkPurchaseLimit('STARS',5000,limits));
  assert.throws(()=>checkPurchaseLimit('STARS',99,limits),/Stars/);
  assert.throws(()=>checkPurchaseLimit('STARS',5001,limits),/Stars/);
  for (const [min,max] of [['49','5000'],['100','10000001'],['100.5','5000'],['100','100'],['0.5','5']]) await assert.rejects(savePurchaseLimits(env,'STARS',min,max),/Stars/);
});
