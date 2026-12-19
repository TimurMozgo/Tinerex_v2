import test from 'node:test';
import assert from 'node:assert/strict';
import {starsWalletWebhook,TOPUP_OWNER} from '../cloudflare-worker/src/stars-wallet.js';
const env={ADMIN_IDS:'6088315974,1246079025',BOT_USERNAME:'Tinerex_bot',TELEGRAM_WEBHOOK_SECRET:'test-secret'};
const msg=(id,text)=>({update_id:12,message:{message_id:4,from:{id},chat:{id},text}});
const callback=(id,data)=>({callback_query:{id:'callback',from:{id},message:{message_id:7,chat:{id}},data}});
function harness({failure,price=15,balance=50}={}) {
  const calls=[],writes=[];let state='prepared';
  const info={name:'Сердце',user_id:'1234567',username:'client',stars:15,telegram_gift_id:'gift-id',reserve_kopecks:2000};
  return {calls,writes,get state(){return state;},deps:{
    sign:async()=> 'a'.repeat(43),notify:async()=>calls.push({method:'notify'}),
    sheet:async(_env,action,p)=>{writes.push({action,p});
      if(action==='stars_gift_info')return info;
      if(action==='stars_gift_prepare'){state='prepared';return {cost_kopecks:2000};}
      if(action==='stars_gift_claim'){if(state!=='prepared')return {canSend:false,state};state='sending';return {canSend:true,user_id:info.user_id,telegram_gift_id:info.telegram_gift_id,stars:15};}
      if(action==='stars_gift_settle')state=p.outcome;
      return {already:false};},
    bot:async(_env,method,p)=>{calls.push({method,p});
      if(method==='getAvailableGifts')return {gifts:[{id:'gift-id',star_count:price}]};
      if(method==='getMyStarBalance')return {amount:balance};
      if(method==='getWebhookInfo')return {url:'https://worker.example/telegram/webhook',allowed_updates:['message','callback_query']};
      if(method==='sendGift'&&failure)throw failure;
      return true;}
  }};
}
test('only owner may request topup; invoice uses XTR and enables precheckout without dropping updates',async()=>{
  const h=harness();await starsWalletWebhook(msg(1246079025,'/topup 15'),env,h.deps);
  assert.equal(h.calls.some(x=>x.method==='sendInvoice'),false);assert.equal(h.writes.length,0);
  await starsWalletWebhook(msg(Number(TOPUP_OWNER),'/topup 15'),env,h.deps);
  const invoice=h.calls.find(x=>x.method==='sendInvoice').p;
  assert.equal(invoice.chat_id,TOPUP_OWNER);assert.equal(invoice.currency,'XTR');assert.deepEqual(invoice.prices,[{label:'Stars бота',amount:15}]);
  const hook=h.calls.find(x=>x.method==='setWebhook').p;assert.equal(hook.drop_pending_updates,false);assert.ok(hook.allowed_updates.includes('pre_checkout_query'));
});
test('invalid amounts cannot create invoices and forwarded invoices cannot be paid by another user',async()=>{
  for(const text of ['/topup 0','/topup -1','/topup 1.5','/topup 10001']){const h=harness();await starsWalletWebhook(msg(Number(TOPUP_OWNER),text),env,h.deps);assert.equal(h.calls.some(x=>x.method==='sendInvoice'),false);}
  const h=harness();await starsWalletWebhook({pre_checkout_query:{id:'x',from:{id:1246079025},currency:'XTR',invoice_payload:'fake',total_amount:15}},env,h.deps);
  assert.equal(h.writes.length,0);assert.equal(h.calls.at(-1).p.ok,false);
});
test('precheckout fails closed on storage error and successful payment is not confused with approval',async()=>{
  const h=harness();h.deps.sheet=async()=>{throw Error('Unavailable');};
  await starsWalletWebhook({pre_checkout_query:{id:'x',from:{id:Number(TOPUP_OWNER)},currency:'XTR',invoice_payload:'payload',total_amount:15}},env,h.deps);
  assert.equal(h.calls.at(-1).p.ok,false);assert.equal(h.calls.some(x=>x.method==='sendGift'),false);
});
test('gift preview requests no expense input and sends nothing before confirmation',async()=>{
  const h=harness();await starsWalletWebhook(callback(6088315974,'sg:ask:123456'),env,h.deps);
  assert.equal(h.calls.some(x=>x.method==='sendGift'),false);
  const confirmation=h.calls.find(x=>x.method==='sendMessage').p;
  assert.match(confirmation.text,/15 Stars/);assert.match(confirmation.text,/1234567/);assert.equal(confirmation.reply_markup.force_reply,undefined);
  assert.equal(h.writes.find(x=>x.action==='stars_gift_prepare').p.actualCostUah,undefined);
});
test('price changes and insufficient balance stop before acquiring send permission',async()=>{
  for(const options of [{price:25},{balance:14}]){const h=harness(options);await starsWalletWebhook(callback(6088315974,'sg:ask:123456'),env,h.deps);assert.equal(h.writes.some(x=>x.action==='stars_gift_prepare'),false);assert.equal(h.calls.some(x=>x.method==='sendGift'),false);}
});
test('confirmation sends the stored gift and recipient once; duplicate callbacks cannot resend',async()=>{
  const h=harness(),data='sg:yes:123456:11111111-1111-4111-8111-111111111111';
  await starsWalletWebhook(callback(6088315974,data),env,h.deps);await starsWalletWebhook(callback(6088315974,data),env,h.deps);
  const sends=h.calls.filter(x=>x.method==='sendGift');assert.equal(sends.length,1);assert.equal(sends[0].p.user_id,1234567);assert.equal(sends[0].p.gift_id,'gift-id');assert.equal(sends[0].p.pay_for_upgrade,false);assert.equal(h.state,'sent');
});
test('ambiguous Telegram result is blocked, not automatically retried or marked delivered',async()=>{
  const h=harness({failure:Error('timeout')}),data='sg:yes:123456:11111111-1111-4111-8111-111111111111';
  await starsWalletWebhook(callback(6088315974,data),env,h.deps);await starsWalletWebhook(callback(6088315974,data),env,h.deps);
  assert.equal(h.calls.filter(x=>x.method==='sendGift').length,1);assert.equal(h.state,'uncertain');assert.equal(h.calls.some(x=>x.method==='notify'),false);
});
test('definite Telegram rejection stays distinct from unknown outcome; outsiders cannot confirm',async()=>{
  const h=harness({failure:Object.assign(Error('insufficient funds'),{telegramRejected:true})});
  await starsWalletWebhook(callback(777,'sg:yes:123456:11111111-1111-4111-8111-111111111111'),env,h.deps);assert.equal(h.writes.length,0);
  await starsWalletWebhook(callback(6088315974,'sg:yes:123456:11111111-1111-4111-8111-111111111111'),env,h.deps);assert.equal(h.state,'failed');
});
