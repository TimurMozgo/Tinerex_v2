import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {backend} from './helpers/pages-backend.js';
import {fixture} from './helpers/d1-fixture.js';
import {prepareMigration,verifyMigration,verificationSQL,validateSnapshot} from '../scripts/d1-migration.mjs';
const adminId='6088315974',user={id:991001,username:'migration_test',first_name:'Перенос'};
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function seal(snapshot){snapshot.integrity={algorithm:'SHA-256',collectionsSHA256:hash(snapshot.collections)};return snapshot;}
function snapshotOf(legacy){return seal({format:'tinerex-d1-v1',snapshotId:randomUUID(),collections:[...legacy.sheets].map(([name,sheet])=>({name,hidden:!!sheet.hidden,rows:JSON.parse(JSON.stringify(sheet.rows))}))});}
function oldCall(legacy,action,payload={}) {const r=legacy.call(action,payload);assert.equal(r.ok,true,action+': '+r.error);return r.data;}
function install(snapshot) {
  const target=fixture(false),prepared=prepareMigration(snapshot);
  target.sqlite.prepare("UPDATE d1_meta SET snapshot_id='' ").run();target.sqlite.exec(prepared.sql);
  const rows=target.sqlite.prepare(verificationSQL).all();target.sqlite.exec(verifyMigration(snapshot,rows));
  return target;
}
function comprehensiveLegacy() {
  const legacy=backend();
  oldCall(legacy,'admin_setting',{adminId,key:'MY_BANK_CARD',value:'1234567890123456'});
  oldCall(legacy,'bootstrap',{user});oldCall(legacy,'bootstrap',{user});
  for(let i=1;i<=4;i++)oldCall(legacy,'bootstrap',{user:{id:user.id+i,username:'invited_'+i,first_name:'Друг '+i},startParam:'ref_'+user.id});
  const customer=legacy.sheets.get('TinerEX Пользователи').rows[1];
  customer[5]=2000.7;customer[12]=55.25;customer[13]=1000;customer[14]=200;
  const orders=[];
  for(const [i,status] of ['completed','rejected','waiting_admin','pending_payment','cancelled','pending_payment'].entries()) {
    const input={user,requestId:randomUUID(),asset:i%2?'GRAM':'STARS',network:i%2?'TON':'TELEGRAM',recipient:i%2?'EQ'+'A'.repeat(46):'@friend_name',uahAmount:100.51+i,cryptoAmount:i%2?2.345678:100+i};
    const order=oldCall(legacy,'create',input).order;orders.push({input,order});
    if(['completed','rejected','waiting_admin'].includes(status))oldCall(legacy,'paid',{code:order.id,actorId:user.id,fileId:'receipt-'+i});
    if(['completed','rejected'].includes(status))oldCall(legacy,'decision',{code:order.id,adminId,approved:status==='completed',reason:'Отклонена для теста'});
    if(status==='cancelled')oldCall(legacy,'cancel',{code:order.id,actorId:user.id});
  }
  const openings=[];
  for(const [i,boxId] of ['daily','spark','pulse','legend','crown'].entries())openings.push(oldCall(legacy,'case_open',{user,requestId:randomUUID(),boxId,roll:0,giftRoll:i?0:99,giftPick:0}).opening);
  oldCall(legacy,'inventory_sell',{actorId:user.id,code:openings[1].id});
  oldCall(legacy,'inventory_withdraw',{actorId:user.id,code:openings[2].id});
  // Include migrated gifts from the old UAH scheme and older crypto prizes.
  legacy.sheets.get('TinerEX Открытия бокса').appendRow(['800001',String(user.id),randomUUID(),'daily','GIFT:ring',1000000,'free',0,'gift_inventory','2026-01-01T00:00:00.000Z',10000,0,'','',0,'',0,1000,100,'']);
  legacy.sheets.get('TinerEX Открытия бокса').appendRow(['800002',String(user.id),randomUUID(),'daily','DOGS',350000000,'free',0,'credited','2026-01-01T00:00:00.000Z']);
  legacy.sheets.get('TinerEX Открытия бокса').appendRow(['800003',String(user.id),randomUUID(),'daily','GRAM',10000000,'free',0,'credited','2026-01-01T00:00:00.000Z']);
  const withdrawal=oldCall(legacy,'case_withdraw',{userId:user.id,asset:'DOGS',address:'EQ'+'A'.repeat(46)}).withdrawal;
  oldCall(legacy,'operator_claim',{kind:'order',code:orders[2].order.id,adminId});
  oldCall(legacy,'stars_topup_create',{actorId:adminId,key:'12345',payload:'topup:12345:'+'a'.repeat(28),amount:15});
  const code=openings[4].id,token=randomUUID();
  oldCall(legacy,'inventory_withdraw',{actorId:user.id,code});
  oldCall(legacy,'operator_claim',{adminId,kind:'gift',code});
  const gift=oldCall(legacy,'stars_gift_info',{adminId,code});
  oldCall(legacy,'stars_gift_prepare',{adminId,code,token,telegramGiftId:gift.telegram_gift_id,stars:gift.stars});
  oldCall(legacy,'stars_gift_claim',{adminId,code,token});
  oldCall(legacy,'stars_gift_settle',{adminId,code,token,outcome:'uncertain'});
  return {legacy,orders,openings,withdrawal,token};
}
function normalized(value) {
  // Only wall-clock metadata is ignored; IDs, amounts, statuses and every other field compare exactly.
  return JSON.parse(JSON.stringify(value,(key,v)=>key==='server_now'?0:typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)?'<timestamp>':v));
}
test('legacy Apps Script export imports every cell; both backends produce equal user state and decisions',async()=>{
  const {legacy,orders,openings,withdrawal,token}=comprehensiveLegacy(),snapshot=snapshotOf(legacy),before=JSON.stringify(snapshot),target=install(snapshot);
  assert.equal(JSON.stringify(snapshot),before,'preparation must not reconcile the original export in place');
  const stored=target.sqlite.prepare('SELECT collection,position,data FROM d1_records').all();
  assert.equal(stored.length,snapshot.collections.reduce((sum,t)=>sum+t.rows.length,0));
  for(const table of snapshot.collections)for(const [i,row] of table.rows.entries())assert.deepEqual(JSON.parse(stored.find(r=>r.collection===table.name&&r.position===i+1).data),row);
  const compare=async(action,payload)=>assert.deepEqual(normalized(await target.call(action,payload)),normalized(oldCall(legacy,action,payload)),action);
  for(let n=0;n<=4;n++) {
    await compare('bootstrap',{user:{...user,id:user.id+n}});
    await compare('case_status',{userId:user.id+n});
  }
  await compare('settings',{});
  await compare('stars_gift_claim',{adminId,code:openings[4].id,token});
  const paid={actorId:adminId,payload:'topup:12345:'+'a'.repeat(28),amount:15,chargeId:'preserved-charge'};
  await compare('stars_topup_check',{...paid,queryId:'query-1'});
  await compare('stars_topup_paid',paid);await compare('stars_topup_paid',paid);
  await compare('create',orders[3].input); // original request ID survives migration
  await compare('paid',{code:orders[3].order.id,actorId:user.id,fileId:'new-receipt'});
  await compare('paid',{code:orders[3].order.id,actorId:user.id,fileId:'new-receipt'});
  await compare('decision',{code:orders[3].order.id,adminId,approved:true});
  await compare('decision',{code:orders[3].order.id,adminId,approved:true});
  await compare('decision',{code:orders[2].order.id,adminId,approved:false,reason:'Не поступила оплата',enforceOwner:true});
  await compare('cancel',{code:orders[5].order.id,actorId:user.id});
  await compare('inventory_sell',{actorId:user.id,code:'800001'});
  await compare('inventory_sell',{actorId:user.id,code:'800001'});
  await compare('inventory_withdraw',{actorId:user.id,code:openings[3].id});
  await compare('gift_finish',{adminId,code:openings[2].id,result:'delivered'});
  await compare('case_finish_withdrawal',{adminId,id:withdrawal.id,result:'rejected'});
  await compare('bootstrap',{user});await compare('case_status',{userId:user.id});
  const archives=target.sqlite.prepare("SELECT data FROM d1_records WHERE collection='TinerEX Пользователи' AND position=2").get();
  assert.deepEqual(JSON.parse(archives.data).slice(12,15),[55.25,1000,200]);
  for(const [name,sheet] of legacy.sheets) {
    const actual=target.sqlite.prepare('SELECT data FROM d1_records WHERE collection=? ORDER BY position').all(name).map(r=>JSON.parse(r.data));
    assert.deepEqual(normalized(actual),normalized(sheet.rows),'raw collection '+name);
  }
});
test('snapshot integrity catches omitted collections, rows, modified balances and missing source checksum',()=>{
  const {legacy}=comprehensiveLegacy(),snapshot=snapshotOf(legacy);
  for(const mutate of [s=>s.collections.pop(),s=>s.collections[0].rows.pop(),s=>s.collections.find(t=>t.name==='TinerEX Пользователи').rows[1][5]=1,s=>delete s.integrity]) {
    const damaged=structuredClone(snapshot);mutate(damaged);assert.throws(()=>prepareMigration(damaged),/integrity/);
  }
});
test('verification blocks missing record, wrong order quantity, missing report, duplicate report and wrong snapshot',()=>{
  const {legacy}=comprehensiveLegacy(),snapshot=snapshotOf(legacy),target=fixture(false);
  target.sqlite.prepare("UPDATE d1_meta SET snapshot_id='' ").run();target.sqlite.exec(prepareMigration(snapshot).sql);
  const rows=target.sqlite.prepare(verificationSQL).all();
  for(const mutate of [
    r=>r.splice(r.findIndex(x=>x.kind==='row'),1),
    r=>{const x=r.find(x=>x.kind==='row'&&x.collection==='TinerEX Заявки'&&x.position===2),v=JSON.parse(x.data);v[8]=999;x.data=JSON.stringify(v);},
    r=>r.splice(r.findIndex(x=>x.kind==='report'),1),
    r=>{const a=r.findIndex(x=>x.kind==='report');r[a+1]=structuredClone(r[a]);},
    r=>{const m=r.find(x=>x.kind==='meta');m.data=JSON.stringify({...JSON.parse(m.data),snapshot_id:randomUUID()});}
  ]){const bad=structuredClone(rows);mutate(bad);assert.throws(()=>verifyMigration(snapshot,bad));}
  assert.equal(target.sqlite.prepare('SELECT import_state FROM d1_meta').get().import_state,'pending');
});
test('a failed CLI verification invalidates a previously prepared activation command',()=>{
  const {legacy}=comprehensiveLegacy(),snapshot=snapshotOf(legacy),dir=fs.mkdtempSync(path.join(os.tmpdir(),'tinerex-migration-check-'));
  fs.writeFileSync(path.join(dir,'snapshot.json'),JSON.stringify(snapshot));fs.writeFileSync(path.join(dir,'rows.json'),'[]');fs.writeFileSync(path.join(dir,'activate.sql'),"UPDATE d1_meta SET import_state='verified';");
  const run=spawnSync(process.execPath,['scripts/d1-migration.mjs','verify',path.join(dir,'snapshot.json'),path.join(dir,'rows.json'),dir],{encoding:'utf8'});
  assert.notEqual(run.status,0);assert.match(fs.readFileSync(path.join(dir,'activate.sql'),'utf8'),/^-- BLOCKED/);
  fs.writeFileSync(path.join(dir,'snapshot.json'),'{broken');fs.writeFileSync(path.join(dir,'activate.sql'),"UPDATE d1_meta SET import_state='verified';");
  const parseFail=spawnSync(process.execPath,['scripts/d1-migration.mjs','verify',path.join(dir,'snapshot.json'),path.join(dir,'rows.json'),dir],{encoding:'utf8'});
  assert.notEqual(parseFail.status,0);assert.match(fs.readFileSync(path.join(dir,'activate.sql'),'utf8'),/^-- BLOCKED/);
});
test('lost response after COMMIT can be retried without a second order or cashback',async()=>{
  const {legacy,orders}=comprehensiveLegacy(),target=install(snapshotOf(legacy));
  const base=target.db.batch.bind(target.db);let loseResponse=false;
  target.db.batch=async statements=>{
    const result=await base(statements);
    if(loseResponse&&statements[0].sql.startsWith('UPDATE d1_meta')&&result[0].meta.changes===1){loseResponse=false;throw new Error('response lost after commit');}
    return result;
  };
  const request={...orders[0].input,requestId:randomUUID()};
  loseResponse=true;await assert.rejects(target.call('create',request),/response lost/);
  const order=(await target.call('create',request)).order;
  assert.equal(target.sqlite.prepare('SELECT count(*) n FROM orders WHERE request_id=?').get(request.requestId).n,1);
  await target.call('paid',{code:order.id,actorId:user.id,fileId:'receipt'});
  const before=(await target.call('bootstrap',{user})).user.florcoin_balance_tenths;
  loseResponse=true;await assert.rejects(target.call('decision',{code:order.id,adminId,approved:true}),/response lost/);
  assert.equal((await target.call('decision',{code:order.id,adminId,approved:true})).already,true);
  assert.equal((await target.call('bootstrap',{user})).user.florcoin_balance_tenths,before+order.cashback_florcoin_tenths);
});
test('a burst of distinct requests with retry preserves all request IDs without duplicate orders',async()=>{
  const {legacy,orders}=comprehensiveLegacy(),target=install(snapshotOf(legacy));
  const requests=Array.from({length:20},()=>({...orders[0].input,requestId:randomUUID()}));
  const execute=async request=>{
    for(let retry=0;retry<8;retry++)try{return await target.call('create',request);}catch(error){if(error.status!==503)throw error;}
    throw new Error('Retry budget exhausted');
  };
  const results=await Promise.all(requests.map(execute));
  assert.equal(new Set(results.map(r=>r.order.id)).size,20);
  for(const request of requests)assert.equal(target.sqlite.prepare('SELECT count(*) n FROM orders WHERE request_id=?').get(request.requestId).n,1);
  assert.equal(target.sqlite.prepare('SELECT count(*) n FROM orders').get().n,26);
});
