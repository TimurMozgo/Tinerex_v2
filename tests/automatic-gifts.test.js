import test from 'node:test';
import assert from 'node:assert/strict';
import {sendAutomaticGift} from '../cloudflare-worker/src/automatic-gifts.js';
function fixture({balance=15,failure,settleFailure=false}={}) {
  let state='',sends=0;const calls=[];
  const deps={sheet:async(_,action,p)=>{
    calls.push({action,p});
    if(action==='stars_auto_info')return state==='sent'?{state,token:'token'}:state&&!['waiting'].includes(state)?{state}:{ready:true,stars:15,telegram_gift_id:'stored',user_id:'123'};
    if(action==='stars_auto_claim'){if(state&&!['waiting'].includes(state))return {canSend:false,state};state='sending';return {canSend:true,user_id:'123',telegram_gift_id:'stored'};}
    if(action==='stars_auto_defer'){if(!state||state==='waiting')state='waiting';return {};}
    if(action==='stars_auto_settle'){if(settleFailure)throw Error('storage down');state=p.outcome;return {};}
    if(action==='notify_claim')return {items:[]};return {};
  },bot:async(_,method,p)=>{calls.push({method,p});if(method==='getAvailableGifts')return {gifts:[{id:'stored',star_count:15}]};if(method==='getMyStarBalance')return {amount:balance};if(method==='sendGift'){sends++;if(failure)throw failure;return true;}return true;}};
  return {deps,calls,get state(){return state;},get sends(){return sends;}};
}
test('automatic gift uses stored recipient once without administrator confirmation',async()=>{
  const h=fixture();await Promise.all([sendAutomaticGift({},h.deps,'123456','123'),sendAutomaticGift({},h.deps,'123456','123')]);
  assert.equal(h.sends,1);assert.equal(h.state,'sent');
  assert.deepEqual(h.calls.find(x=>x.method==='sendGift').p,{user_id:123,gift_id:'stored',pay_for_upgrade:false,text:'🎁 Этот подарок — для тебя!\nСпасибо, что выбираешь Tinerex 💙'});
  await sendAutomaticGift({},h.deps,'123456','123');assert.equal(h.sends,1);
});
test('insufficient balance queues gift and triggers durable notification processing',async()=>{
  const h=fixture({balance:14});await sendAutomaticGift({},h.deps,'123456','123');
  assert.equal(h.sends,0);assert.equal(h.state,'waiting');assert.match(h.calls.find(x=>x.action==='stars_auto_defer').p.error,/требуется 15, на балансе 14/);assert.ok(h.calls.some(x=>x.action==='notify_claim'));
});
test('unknown result and failed settlement never resend automatically',async()=>{
  for(const options of [{failure:Error('timeout')},{settleFailure:true}]) {
    const h=fixture(options);await sendAutomaticGift({},h.deps,'123456','123').catch(()=>{});await sendAutomaticGift({},h.deps,'123456','123').catch(()=>{});
    assert.equal(h.sends,1);assert.ok(['uncertain','sending'].includes(h.state));
  }
});
test('explicit Telegram refusal is recorded as failed, not sent or blindly retried',async()=>{
  const h=fixture({failure:Object.assign(Error('forbidden'),{telegramRejected:true})});await sendAutomaticGift({},h.deps,'123456','123');await sendAutomaticGift({},h.deps,'123456','123');assert.equal(h.sends,1);assert.equal(h.state,'failed');
});
