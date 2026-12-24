import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import {createHash} from 'node:crypto';
import {d1Action,runD1Reports} from '../cloudflare-worker/src/d1-store.js';
import {BUSINESS_SOURCE_HASH} from '../cloudflare-worker/src/d1-business.generated.js';
import {prepareMigration,verifyMigration,verificationSQL} from '../scripts/d1-migration.mjs';

import {fixture} from './helpers/d1-fixture.js';

const user={id:991001,username:'client_name',first_name:'Client'},adminId='6088315974';
async function purchase() {
  const f=fixture();await f.call('admin_setting',{adminId,key:'MY_BANK_CARD',value:'1234567890123456'});
  await f.call('bootstrap',{user});
  const input={user,requestId:crypto.randomUUID(),asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,cryptoAmount:100};
  return {...f,input};
}
test('D1 concurrent duplicate creates have one order and one reportable event',async()=>{
  const f=await purchase();
  const orders=await Promise.all(Array.from({length:4},()=>f.call('create',f.input)));
  assert.equal(new Set(orders.map(r=>r.order.id)).size,1);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM orders').get().n,1);
  assert.equal(f.sqlite.prepare("SELECT count(*) n FROM d1_records WHERE collection='TinerEX События' AND json_extract(data,'$[2]')='created'").get().n,1);
});
test('D1 approval is atomic with cashback and outbox; retry credits exactly once',async()=>{
  const f=await purchase(),order=(await f.call('create',f.input)).order;
  await f.call('paid',{code:order.id,actorId:user.id,fileId:'receipt'});
  const before=f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n;
  f.failNext();await assert.rejects(f.call('decision',{code:order.id,adminId,approved:true}),/injected/);
  assert.equal(f.sqlite.prepare('SELECT status FROM orders').get().status,'waiting_admin');
  assert.equal(f.sqlite.prepare('SELECT stored_rex FROM balances').get().stored_rex,0);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n,before);
  await Promise.all([f.call('decision',{code:order.id,adminId,approved:true}),f.call('decision',{code:order.id,adminId,approved:true})]);
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,200);
});
test('D1 refuses unverified storage and never falls back to Sheets',async()=>{
  const f=fixture(false);await assert.rejects(f.call('settings',{}),/проверки/);
  await assert.rejects(d1Action({DATA_BACKEND:'d1'},'settings',{}),/не подключено/);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_records').get().n,0);
});
test('parallel paid cases cannot overspend REX; daily opening and retries are deduplicated',async()=>{
  const f=await purchase();
  f.sqlite.prepare("UPDATE d1_records SET data=json_set(data,'$[5]',50) WHERE collection='TinerEX Пользователи' AND position=2").run();
  const open={user,boxId:'spark',roll:0,giftRoll:99,giftPick:0};
  const results=await Promise.allSettled([f.call('case_open',{...open,requestId:crypto.randomUUID()}),f.call('case_open',{...open,requestId:crypto.randomUUID()})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,0);
  const daily={...open,boxId:'daily',requestId:crypto.randomUUID()};
  const a=await f.call('case_open',daily),b=await f.call('case_open',daily);assert.equal(a.opening.id,b.opening.id);assert.equal(b.replayed,true);
});
test('report failures leave queue intact without affecting working orders',async()=>{
  const f=await purchase();await f.call('create',f.input);
  await assert.rejects(runD1Reports(f.env,async()=>{throw new Error('offline');}),/offline/);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM d1_reports WHERE delivered_at IS NOT NULL').get().n,0);
  await assert.rejects(runD1Reports(f.env,async()=>({ids:[]})),/acknowledgement/);
  await runD1Reports(f.env,async(_env,action,p)=>{assert.equal(action,'d1_report');return {snapshotId:p.snapshotId,ids:p.items.map(r=>r.id)};});
  assert.ok(f.sqlite.prepare('SELECT count(*) n FROM d1_reports WHERE delivered_at IS NOT NULL').get().n>0);
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM orders').get().n,1);
});
test('inventory sale and withdrawal cannot both win; notifications keep lease ownership',async()=>{
  const f=await purchase();
  f.sqlite.prepare("UPDATE d1_records SET data=json_set(data,'$[5]',50) WHERE collection='TinerEX Пользователи' AND position=2").run();
  const gift=(await f.call('case_open',{user,boxId:'spark',requestId:crypto.randomUUID(),roll:0,giftRoll:0,giftPick:0})).opening;
  const outcomes=await Promise.allSettled([f.call('inventory_sell',{actorId:user.id,code:gift.id}),f.call('inventory_withdraw',{actorId:user.id,code:gift.id})]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  const status=await f.call('case_status',{userId:user.id});
  assert.ok(['gift_sold','gift_pending'].includes(status.history[0].status));
  const order=(await f.call('create',f.input)).order;await f.call('paid',{code:order.id,actorId:user.id,fileId:'receipt'});
  const claims=await Promise.all([f.call('notify_claim',{}),f.call('notify_claim',{})]);
  const all=claims.flatMap(r=>r.items);assert.equal(new Set(all.map(i=>i.id)).size,all.length);
  assert.ok(all.length>=3);
  assert.equal((await f.call('notify_settle',{id:all[0].id,lease:'wrong',status:'sent'})).stale,true);
});
test('three referrals award one bonus opening and maintenance blocks D1 writes',async()=>{
  const f=await purchase();
  for(let n=1;n<=3;n++)await f.call('bootstrap',{user:{id:user.id+n,first_name:'Referral'},startParam:'ref_'+user.id});
  assert.equal((await f.call('case_status',{userId:user.id})).bonus_opens,1);
  await f.call('maintenance_set',{adminId,enabled:true});
  await assert.rejects(f.call('create',f.input),e=>e.code==='MAINTENANCE');
  assert.equal(f.sqlite.prepare('SELECT count(*) n FROM orders').get().n,0);
});
test('offline import keeps raw balances, archives, pending orders and verifies every cell before activation',async()=>{
  const source=await purchase();await source.call('create',source.input);
  source.sqlite.prepare("UPDATE d1_records SET data=json_set(data,'$[5]',80,'$[12]',55,'$[13]',1000,'$[14]',200) WHERE collection='TinerEX Пользователи' AND position=2").run();
  const snapshot={format:'tinerex-d1-v1',snapshotId:crypto.randomUUID(),collections:source.sqlite.prepare('SELECT * FROM d1_collections').all().map(t=>({name:t.name,hidden:!!t.hidden,rows:source.sqlite.prepare('SELECT data FROM d1_records WHERE collection=? ORDER BY position').all(t.name).map(r=>JSON.parse(r.data))}))};
  snapshot.integrity={algorithm:'SHA-256',collectionsSHA256:createHash('sha256').update(JSON.stringify(snapshot.collections)).digest('hex')};
  const result=prepareMigration(snapshot),target=fixture(false);
  target.sqlite.prepare("UPDATE d1_meta SET snapshot_id='' ").run();target.sqlite.exec(result.sql);
  const verified=verifyMigration(snapshot,target.sqlite.prepare(verificationSQL).all());
  assert.equal(result.manifest.users[0].rex_tenths,800);
  assert.deepEqual(result.manifest.users[0].archived_uah,[55,1000,200]);
  target.sqlite.exec(verified);assert.equal((await target.call('bootstrap',{user})).user.florcoin_balance_tenths,800);
  const corrupt=fixture(false);corrupt.sqlite.prepare("UPDATE d1_meta SET snapshot_id='' ").run();corrupt.sqlite.exec(result.sql);
  corrupt.sqlite.prepare("UPDATE d1_records SET data=json_set(data,'$[5]',1) WHERE collection='TinerEX Пользователи' AND position=2").run();
  assert.throws(()=>verifyMigration(snapshot,corrupt.sqlite.prepare(verificationSQL).all()),/mismatch/);
});
