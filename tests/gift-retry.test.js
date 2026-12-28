import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/d1-fixture.js';
import {inspectGiftRetries,prepareGiftRetry} from '../cloudflare-worker/src/gift-retry.js';

const OPEN='TinerEX Открытия бокса', SEND='TinerEX Отправки подарков';
function setup({balance=15,status='waiting',openingStatus='gift_pending'}={}) {
  const f=fixture();f.env.ADMIN_IDS='42';
  const opening=['950411','1476565683','request','shine','GIFT:bear',0,'free',0,openingStatus,'2026-12-27',0,0,'','','','',0,0,15,'2026-12-27'];
  const send=['950411','automatic','',''+status,'1476565683','bear-id',15,0,0,'','private reason',0];
  for(const [name,row] of [[OPEN,opening],[SEND,send]]) {
    f.sqlite.prepare('INSERT INTO d1_collections(name,row_count) VALUES(?,2)').run(name);
    f.sqlite.prepare('INSERT INTO d1_records VALUES(?,2,?)').run(name,JSON.stringify(row));
  }
  const methods=[];
  const deps={sheet:async()=>{throw Error('unexpected business action');},bot:async(_,method)=>{
    methods.push(method);
    if(method==='getMyStarBalance')return {amount:balance};
    if(method==='getAvailableGifts')return {gifts:[{id:'bear-id',star_count:15},{id:'5170145012310081615',star_count:15}]};
    throw Error('Sending is forbidden in these tests');
  }};
  return {...f,deps,methods,row:name=>JSON.parse(f.sqlite.prepare('SELECT data FROM d1_records WHERE collection=?').get(name).data)};
}
const input={confirmed:true,choice:'original',expectedGift:'bear'};
test('admin inspection is read-only, including cancelled withdrawals',async()=>{
  for(const openingStatus of ['gift_pending','gift_inventory']) {
    const f=setup({openingStatus});const before=f.row(OPEN);
    const result=await inspectGiftRetries(f.env,f.deps,'42');
    assert.equal(result.items[0].can_retry,true);
    assert.equal(result.items[0].restored,openingStatus==='gift_inventory');
    assert.deepEqual(f.row(OPEN),before);
    assert.equal(f.sqlite.prepare('SELECT revision FROM d1_meta').get().revision,0);
    assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n,0);
    assert.ok(!f.methods.includes('sendGift'));
  }
});
test('insufficient balance is admin-only diagnostic and blocks preparation',async()=>{
  const f=setup({balance:0});const result=await inspectGiftRetries(f.env,f.deps,'42');
  assert.match(result.items[0].reason,/Недостаточно Stars/);
  assert.equal(result.items[0].can_retry,false);
  await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',input),/Недостаточно/);
  await assert.rejects(inspectGiftRetries(f.env,f.deps,'1476565683'),/Нет доступа/);
  assert.equal(f.row(OPEN)[15],'');
});
test('pending original retry keeps durable state and never itself sends',async()=>{
  const f=setup();const before=f.row(OPEN);
  assert.deepEqual(await prepareGiftRetry(f.env,f.deps,'42','950411',input),{code:'950411',actorId:'1476565683'});
  assert.deepEqual(f.row(OPEN),before);assert.ok(!f.methods.includes('sendGift'));
});
test('uncertain, sending, sent and failed records cannot be retried',async()=>{
  for(const status of ['uncertain','sending','sent','failed']) {
    const f=setup({status});
    assert.equal((await inspectGiftRetries(f.env,f.deps,'42')).items[0].can_retry,false);
    await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',input),/уже обработана/);
  }
});
test('explicit replacement changes gift atomically and retains recipient and amounts',async()=>{
  const f=setup();const before=f.row(OPEN);
  await prepareGiftRetry(f.env,f.deps,'42','950411',{...input,choice:'heart'});
  const after=f.row(OPEN);assert.equal(after[4],'GIFT:heart');
  for(const i of [0,1,2,3,5,6,7,10,11,17,18])assert.equal(after[i],before[i]);
  assert.equal(f.row(SEND)[5],'5170145012310081615');
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n,2);
  await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',{...input,choice:'heart'}),/изменился/);
});
test('replacement failure rolls back every record and report',async()=>{
  const f=setup(),before=f.row(OPEN),send=f.row(SEND);f.failNext();
  await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',{...input,choice:'heart'}),/injected/);
  assert.deepEqual(f.row(OPEN),before);assert.deepEqual(f.row(SEND),send);
  assert.equal(f.sqlite.prepare('SELECT revision FROM d1_meta').get().revision,0);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n,0);
});
test('missing confirmation or stale gift is rejected',async()=>{
  const f=setup();
  await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',{...input,confirmed:false}),/Подтвердите/);
  await assert.rejects(prepareGiftRetry(f.env,f.deps,'42','950411',{...input,expectedGift:'heart'}),/изменился/);
});
