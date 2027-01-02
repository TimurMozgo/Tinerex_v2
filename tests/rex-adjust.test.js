import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './helpers/d1-fixture.js';
import {d1Action} from '../cloudflare-worker/src/d1-store.js';
import {adjustRex,parseRexAmount} from '../cloudflare-worker/src/rex-adjust.js';

const user={id:991001,username:'client_name',first_name:'Client'},adminId='6088315974';
const grant=(f,input)=>d1Action(f.env,(book,data)=>adjustRex(book,data),{adminId,...input});

test('admin REX grant lands in D1, shows in the app balance and is logged',async()=>{
  const f=fixture();await f.call('bootstrap',{user});
  const before=f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n;
  const result=await grant(f,{user:'991001',amount:25,note:'тест'});
  assert.deepEqual([result.before,result.after],[0,25]);
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,250);
  assert.equal(f.sqlite.prepare("SELECT count(*) n FROM d1_records WHERE collection='TinerEX События' AND json_extract(data,'$[2]')='rex_grant'").get().n,1);
  assert.ok(f.sqlite.prepare('SELECT count(*) n FROM d1_reports').get().n>before,'the change reaches the report outbox');
});
test('admin REX grant finds users by @username, supports decimals and deductions',async()=>{
  const f=fixture();await f.call('bootstrap',{user});
  await grant(f,{user:'@Client_Name',amount:10.5});
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,105);
  await grant(f,{user:'991001',amount:-0.5});
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,100);
});
test('admin REX grant rejects unknown users, overdrafts and bad amounts without changing anything',async()=>{
  const f=fixture();await f.call('bootstrap',{user});await grant(f,{user:'991001',amount:5});
  await assert.rejects(grant(f,{user:'123',amount:1}),/не найден/);
  await assert.rejects(grant(f,{user:'991001',amount:-6}),/Нельзя списать/);
  await assert.rejects(grant(f,{user:'',amount:1}),/Укажите/);
  assert.equal((await f.call('bootstrap',{user})).user.florcoin_balance_tenths,50);
  for(const bad of ['0','abc','1.55','','-','2000000'])assert.throws(()=>parseRexAmount(bad));
  assert.equal(parseRexAmount('12,5'),12.5);assert.equal(parseRexAmount('-3'),-3);
});
