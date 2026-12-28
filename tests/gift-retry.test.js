import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {fixture} from './helpers/d1-fixture.js';
import {inspectGiftRetries,prepareGiftRetry} from '../cloudflare-worker/src/gift-retry.js';
import {runApprovedGiftCompensations,COMPENSATION_PREFIX,COMPENSATION_BEAR_ID} from '../cloudflare-worker/src/gift-compensation.js';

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

function compensationFixture({balance=50,price=50,confirmed=true,failure}={}) {
  const f=setup(),row=f.row(OPEN),calls=[];
  row[15]=COMPENSATION_PREFIX+JSON.stringify({code:String(row[0]),user_id:String(row[1]),original_gift:'bear',original_stars:15,gift_id:COMPENSATION_BEAR_ID,stars:50,confirmed,admin_id:'42'});
  f.env.GIFT_COMPENSATIONS=JSON.stringify([JSON.parse(row[15].slice(COMPENSATION_PREFIX.length))]);
  f.sqlite.prepare('UPDATE d1_records SET data=? WHERE collection=?').run(JSON.stringify(row),OPEN);
  const deps={sheet:async(_,action,p)=>{calls.push({action,p});},bot:async(_,method,p)=>{
    calls.push({method,p});if(method==='getMyStarBalance')return {amount:balance};
    if(method==='getAvailableGifts')return {gifts:[{id:COMPENSATION_BEAR_ID,star_count:price}]};
    if(method==='sendGift'){if(failure)throw failure;return true;}throw Error('unexpected method');
  }};
  return {...f,calls,deps};
}
test('approved compensation sends exactly one 50-Star bear with concurrent workers',async()=>{
  const f=compensationFixture(),before=f.row(OPEN);
  await Promise.all([runApprovedGiftCompensations(f.env,f.deps),runApprovedGiftCompensations(f.env,f.deps)]);
  await runApprovedGiftCompensations(f.env,f.deps);
  const sends=f.calls.filter(x=>x.method==='sendGift');assert.equal(sends.length,1);
  assert.equal(sends[0].p.gift_id,COMPENSATION_BEAR_ID);assert.equal(String(sends[0].p.user_id),before[1]);
  assert.equal(f.row(SEND)[6],50);assert.equal(f.row(OPEN)[18],50);
  for(const i of [0,1,2,3,4,5,6,7,10,11,17])assert.equal(f.row(OPEN)[i],before[i]);
  assert.equal(f.calls.find(x=>x.action==='stars_auto_settle').p.outcome,'sent');
});
test('compensation requires explicit approval, enough Stars and exact approved price',async()=>{
  for(const opts of [{confirmed:false},{balance:49},{price:51}]){
    const f=compensationFixture(opts),before=f.row(OPEN);await runApprovedGiftCompensations(f.env,f.deps);
    assert.equal(f.calls.filter(x=>x.method==='sendGift').length,0);assert.deepEqual(f.row(OPEN),before);
  }
});
test('compensation rejects an approval bound to a different recipient',async()=>{
  const f=compensationFixture(),row=f.row(OPEN);row[1]='111222';
  f.sqlite.prepare('UPDATE d1_records SET data=? WHERE collection=?').run(JSON.stringify(row),OPEN);
  await runApprovedGiftCompensations(f.env,f.deps);assert.equal(f.calls.length,0);
});
test('ambiguous compensation delivery is never retried',async()=>{
  const f=compensationFixture({failure:Error('timeout')});await runApprovedGiftCompensations(f.env,f.deps);await runApprovedGiftCompensations(f.env,f.deps);
  assert.equal(f.calls.filter(x=>x.method==='sendGift').length,1);assert.equal(f.calls.find(x=>x.action==='stars_auto_settle').p.outcome,'uncertain');
});
test('compensation claim rollback sends nothing and preserves original gift',async()=>{
  const f=compensationFixture(),before=f.row(OPEN);f.failNext();
  await assert.rejects(runApprovedGiftCompensations(f.env,f.deps),/injected/);
  assert.deepEqual(f.row(OPEN),before);assert.equal(f.row(SEND)[3],'waiting');assert.equal(f.calls.filter(x=>x.method==='sendGift').length,0);
});

function viewFixture({item={},error=false,confirmed=false}={}) {
  class Element {
    constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.textContent='';}
    append(...children){this.children.push(...children);}
    replaceChildren(){this.children=[];}
    setAttribute(){}
    addEventListener(name,fn){this.listeners[name]=fn;}
    querySelectorAll(tag){return this.children.flatMap(e=>[...(e.tag===tag?[e]:[]),...e.querySelectorAll(tag)]);}
  }
  const nodes=Object.fromEntries(['gift-retry-check','gift-retry-list','gift-retry-summary'].map(id=>[id,new Element('div')]));
  const calls=[],row={id:'123456',user_id:'999111',gift_id:'bear',stars:15,can_retry:true,reason:'',...item};
  const context=vm.createContext({document:{createElement:tag=>new Element(tag)},$:id=>nodes[id],state:{isAdmin:true,user:{tg_id:'42'}},upcomingGifts:[['bear','Медведь']],confirmAction:async()=>confirmed,api:async(path,options)=>{calls.push({path,options});if(error)throw Error('network failure');if(path.endsWith('/release')){row.owner='';row.reason='';row.can_retry=true;}return {balance:30,items:[row]};}});
  const source=fs.readFileSync('public/app.js','utf8');
  vm.runInContext(source.slice(source.indexOf('let giftAdminLoading='),source.indexOf('async function refreshGiftAdmin(')),context);
  return {calls,nodes,render:()=>context.checkGiftRetries(),button:label=>nodes['gift-retry-list'].querySelectorAll('button').find(b=>b.textContent===label)};
}
test('gift UI inspection never sends and does not offer an unrelated replacement',async()=>{
  const f=viewFixture({item:{can_replace_heart:true}});await f.render();
  assert.equal(f.nodes['gift-retry-list'].querySelectorAll('button').length,1);
  assert.equal(f.nodes['gift-retry-list'].querySelectorAll('select').length,0);
  await f.button('Повторить отправку').listeners.click();
  assert.ok(f.calls.every(x=>!x.options));
});
test('gift UI confirmation retries only the stored prize and reports acceptance, not delivery',async()=>{
  const f=viewFixture({confirmed:true});await f.render();await f.button('Повторить отправку').listeners.click();
  const posted=f.calls.filter(x=>x.options?.method==='POST');assert.equal(posted.length,1);
  assert.equal(JSON.parse(posted[0].options.body).choice,'original');
  assert.ok(f.button('Запрос принят'));assert.ok(f.button('Обновить статус'));
});
test('gift UI releases only own assigned request then rechecks without sending',async()=>{
  const f=viewFixture({item:{owner:'42',can_retry:false,reason:'Закреплена'}});await f.render();
  await f.button('Освободить и проверить').listeners.click();
  assert.ok(f.button('Повторить отправку'));
  assert.deepEqual(f.calls.filter(x=>x.options).map(x=>x.path),['/admin/operations/gift/123456/release']);
});
test('unavailable gift has explanation instead of an inactive send button',async()=>{
  const f=viewFixture({item:{can_retry:false,reason:'Подарок временно недоступен в Telegram.'}});await f.render();
  assert.equal(f.nodes['gift-retry-list'].querySelectorAll('button').length,0);
});
test('gift check network failure stays visible and leaves refresh usable',async()=>{
  const f=viewFixture({error:true});await f.render();
  assert.match(f.nodes['gift-retry-summary'].textContent,/network failure/);
  assert.equal(f.nodes['gift-retry-check'].disabled,false);
});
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
