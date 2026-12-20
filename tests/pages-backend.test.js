import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

function backend() {
  const sheets=new Map();
  const book={
    getSheetByName:name=>sheets.get(name),
    insertSheet(name) {
      const rows=[];
      const sheet={
        rows,
        getLastRow:()=>rows.length,
        getMaxRows:()=>1000,
        setFrozenRows(){},
        isSheetHidden(){return !!this.hidden;},
        hideSheet(){this.hidden=true;},
        deleteRow(number){rows.splice(number-1,1);},
        appendRow(row){rows.push([...row]);},
        getRange(start,column,height,width){
          if(typeof start==='string') throw new Error('Unexpected A1 range');
          return {
            setNumberFormat(){return this;},
            getDisplayValues(){return Array.from({length:height},(_,offset)=>Array.from({length:width},(_,index)=>String(rows[start-1+offset]?.[column-1+index] ?? '')));},
            getValues(){return Array.from({length:height},(_,offset)=>Array.from({length:width},(_,index)=>rows[start-1+offset]?.[column-1+index] ?? ''));},
            setValues(values){values.forEach((row,offset)=>{if(!rows[start-1+offset]) rows[start-1+offset]=[];row.forEach((value,index)=>{rows[start-1+offset][column-1+index]=value;});});return this;},
            setValue(value){return this.setValues([[value]]);}
          };
        }
      };
      sheets.set(name,sheet);return sheet;
    }
  };
  const secret='a-secret-longer-than-32-characters-for-tests';
  const context={
    SpreadsheetApp:{getActiveSpreadsheet:()=>book,flush(){}},
    PropertiesService:{getScriptProperties:()=>({getProperty:()=>secret})},
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    Utilities:{getUuid:()=>crypto.randomUUID(),computeHmacSha256Signature:(value,key)=>[...crypto.createHmac('sha256',key).update(value).digest()],base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString('base64url')},
    ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return {text,setMimeType(){return this;}};}},
    console:{error(){}},Date,JSON,Math,Map,Set,Number,String,Array,Object,RegExp
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('google-apps-script/TinerexInstall.gs','utf8'),context);
  const call=(action,payload)=>{
    const signed=JSON.stringify({issuedAt:Date.now(),action,payload});
    const signature=crypto.createHmac('sha256',secret).update(signed).digest('base64url');
    return JSON.parse(context.doPost({postData:{contents:JSON.stringify({signed,signature})}}).text);
  };
  return {call,sheets};
}

function purchaseFixture() {
  const fixture=backend(),{call,sheets}=fixture,user={id:991001,username:'fault_test',first_name:'Test'};
  call('settings',{});sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
  call('bootstrap',{user});call('bootstrap',{user});
  const order=call('create',{user,requestId:crypto.randomUUID(),asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,cryptoAmount:100}).data.order;
  call('paid',{code:order.id,actorId:user.id,fileId:'receipt'});
  return {...fixture,user,code:order.id,customer:sheets.get('TinerEX Пользователи').rows[1]};
}

test('two admins cannot own one order, and explicit release transfers ownership',()=>{
  const {call,code}=purchaseFixture(),a='6088315974',b='1246079025';
  assert.equal(call('decision',{code,adminId:a,approved:true,enforceOwner:true}).ok,false);
  assert.equal(call('operator_claim',{kind:'order',code,adminId:a}).data.owner,a);
  assert.equal(call('operator_claim',{kind:'order',code,adminId:b}).ok,false);
  assert.equal(call('operator_release',{kind:'order',code,adminId:b}).ok,false);
  assert.equal(call('decision',{code,adminId:b,approved:true,enforceOwner:true}).ok,false);
  assert.equal(call('operator_release',{kind:'order',code,adminId:a}).ok,true);
  assert.equal(call('operator_claim',{kind:'order',code,adminId:b}).data.owner,b);
  assert.equal(call('decision',{code,adminId:b,approved:true,enforceOwner:true}).ok,true);
  assert.equal(call('operator_claim',{kind:'order',code,adminId:a}).ok,false);
});

test('approval recovers cashback after a terminal write and failed balance write, once',()=>{
  const {call,sheets,user,code,customer}=purchaseFixture();
  const sheet=sheets.get('TinerEX Пользователи'),range=sheet.getRange;let fail=true;
  sheet.getRange=function(...args){const r=range.apply(this,args);if(args[1]===6 && fail){const write=r.setValues;r.setValues=function(v){fail=false;throw new Error('interrupted balance write');};}return r;};
  assert.equal(call('decision',{code,adminId:'6088315974',approved:true}).ok,false);
  assert.equal(sheets.get('TinerEX Заявки').rows[1][11],'completed');
  assert.equal(customer[5],0);
  assert.equal(call('bootstrap',{user}).data.user.florcoin_balance_tenths,200);
  assert.equal(call('decision',{code,adminId:'6088315974',approved:true}).data.already,true);
  assert.equal(call('bootstrap',{user}).data.user.florcoin_balance_tenths,200);
  assert.equal(customer[5],20);
  customer[5]=100;
  assert.equal(call('bootstrap',{user}).data.user.florcoin_balance_tenths,1000);
});

test('gift fund and delivered-gift refund recover from interrupted balance writes',()=>{
  const {call,sheets,user,code,customer}=purchaseFixture(),adminId='6088315974';
  call('decision',{code,adminId,approved:true});
  const sheet=sheets.get('TinerEX Пользователи'),range=sheet.getRange;let fail=false;
  sheet.getRange=function(...args){const r=range.apply(this,args);if(args[1]===13 && fail){r.setValues=()=>{fail=false;throw new Error('interrupted gift balance');};}return r;};
  fail=true;
  assert.equal(call('gift_accounting',{code,adminId,purchaseUah:80,feesUah:0}).ok,false);
  assert.equal(call('gift_accounting',{code,adminId,purchaseUah:80,feesUah:0}).data.already,true);
  assert.equal(customer[12],4);assert.equal(sheets.get('TinerEX Подарочный фонд').rows.length,2);
  customer[12]=100;
  const opened=call('case_open',{user,boxId:'daily',requestId:crypto.randomUUID(),roll:0,giftRoll:0,giftPick:2}).data;
  assert.equal(opened.opening.gift_id,'cup');
  const gift=opened.opening.id;
  assert.equal(call('inventory_withdraw',{actorId:user.id,code:gift}).ok,true);
  assert.equal(call('operator_claim',{kind:'gift',code:gift,adminId}).ok,true);
  assert.equal(call('gift_finish',{code:gift,adminId:'1246079025',enforceOwner:true,result:'delivered',actualCostUah:80}).ok,false);
  fail=true;
  assert.equal(call('gift_finish',{code:gift,adminId,enforceOwner:true,result:'delivered',actualCostUah:80}).ok,false);
  assert.equal(call('gift_finish',{code:gift,adminId,enforceOwner:true,result:'delivered',actualCostUah:80}).data.already,true);
  assert.equal(customer[12],20);
});

test('notification recovery deduplicates partial enqueues, retries one recipient and rejects stale leases',()=>{
  const {call,sheets,code}=purchaseFixture();
  const first=call('notify_claim',{}).data.items;
  assert.equal(first.length,3);assert.equal(new Set(first.map(item=>item.id)).size,3);
  assert.equal(call('notify_claim',{}).data.items.length,0);
  assert.equal(call('notify_settle',{id:first[0].id,lease:'wrong',status:'sent'}).data.stale,true);
  for(const item of first)call('notify_settle',{id:item.id,lease:item.lease,status:'sent'});
  call('decision',{code,adminId:'6088315974',approved:true});
  const queue=sheets.get('TinerEX Уведомления'),append=queue.appendRow;let fail=true;
  queue.appendRow=function(row){append.call(this,row);if(fail){fail=false;throw new Error('interrupted enqueue');}};
  assert.equal(call('notify_claim',{}).ok,false);
  const terminal=call('notify_claim',{}).data.items;
  assert.equal(terminal.length,3);assert.equal(queue.rows.length,7);
  for(const item of terminal)call('notify_settle',{id:item.id,lease:item.lease,status:item===terminal[0]?'pending':'sent',retryAt:Date.now()+2000});
  queue.rows.find(row=>row[0]===terminal[0].id)[5]=0;
  const retry=call('notify_claim',{}).data.items;
  assert.equal(retry.length,1);assert.equal(retry[0].id,terminal[0].id);assert.notEqual(retry[0].lease,terminal[0].lease);
});

test('only admins can change manual crypto prices in the settings sheet',()=>{
  const {call,sheets}=backend();
  const initial=call('settings',{}).data.assetPrices;
  assert.ok(initial.DOGS>0 && initial.GRAM>0 && initial.TRUMP>0 && initial.DASH>0);
  assert.equal(call('admin_setting',{adminId:'123456789',key:'ASSET_USD_GRAM',value:'1.1'}).ok,false);
  assert.equal(call('admin_setting',{adminId:'6088315974',key:'ASSET_USD_GRAM',value:'-1'}).ok,false);
  assert.equal(call('admin_setting',{adminId:'6088315974',key:'ASSET_USD_GRAM',value:'1.1'}).data.value,'1.1');
  assert.equal(call('settings',{}).data.assetPrices.GRAM,1.1);
  assert.equal(sheets.get('TinerEX Настройки').rows.filter(row=>row[0]==='ASSET_USD_GRAM').length,1);
});

test('sheet is the source of truth and decisions are one-time',()=>{
  const {call,sheets}=backend();
  const user={id:123456789,username:'client_name',first_name:'Client'};
  assert.equal(call('bootstrap',{user}).ok,true);
  assert.equal(call('settings',{}).ok,true);
  const settings=sheets.get('TinerEX Настройки');
  settings.rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234 5678 9012 3456';
  const input={user,requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100.5,cryptoAmount:93};
  const created=call('create',input);
  assert.equal(created.ok,true);
  assert.match(created.data.order.public_code,/^\d{6}$/);
  assert.equal(created.data.order.uah_amount,100.5);
  assert.equal(call('create',input).data.order.public_code,created.data.order.public_code);
  assert.equal(sheets.get('TinerEX Черновики').rows.length,2);
  assert.equal(sheets.get('TinerEX Заявки').rows.length,1);
  const code=created.data.order.public_code;
  assert.equal(call('paid',{code,actorId:user.id,fileId:'photo-file-id'}).data.order.status,'waiting_admin');
  assert.equal(call('decision',{code,adminId:'6088315974',approved:false,reason:''}).ok,false);
  const rejected=call('decision',{code,adminId:'6088315974',approved:false,reason:'Оплата не поступила'});
  assert.equal(rejected.data.order.status,'rejected');
  assert.equal(rejected.data.order.rejection_reason,'Оплата не поступила');
  assert.equal(call('decision',{code,adminId:'1246079025',approved:true}).ok,false);
  const history=call('bootstrap',{user}).data.orders;
  assert.equal(history[0].status,'rejected');
  assert.equal(history[0].rejection_reason,'Оплата не поступила');
  assert.ok(sheets.get('TinerEX События').rows.some(row=>row[2]==='rejected'));
});

test('numeric codes and Telegram IDs read from Google Sheets remain findable',()=>{
  const {call,sheets}=backend();
  const user={id:6088315974,username:'tinellar',first_name:'TINELLAR'};
  call('bootstrap',{user});
  call('settings',{});
  sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
  const input={user,requestId:'12345678-1234-4234-8234-123456789abc',asset:'STARS',network:'TELEGRAM',recipient:'@Tinellar',uahAmount:100,cryptoAmount:92};
  const created=call('create',input).data.order;
  const orderRow=sheets.get('TinerEX Черновики').rows[1];
  orderRow[0]=Number(created.id);
  orderRow[2]=Number(user.id);
  sheets.get('TinerEX Пользователи').rows[1][0]=Number(user.id);

  assert.equal(call('create',input).data.order.id,created.id);
  assert.equal(sheets.get('TinerEX Черновики').rows.length,2);
  assert.equal(sheets.get('TinerEX Заявки').rows.length,1);
  assert.equal(call('bootstrap',{user}).data.orders[0].id,created.id);
  assert.equal(sheets.get('TinerEX Пользователи').rows.length,2);
  assert.equal(call('order',{code:created.id,actorId:user.id}).data.order.id,created.id);
  assert.equal(call('paid',{code:created.id,actorId:user.id,fileId:'receipt-file-id'}).data.order.status,'waiting_admin');
  assert.equal(call('decision',{code:created.id,adminId:String(user.id),approved:true}).data.order.status,'completed');
});

test('approved purchase credits cashback once and referral reward is immediate',()=>{
  const {call,sheets}=backend();
  const inviter={id:900001,username:'inviter',first_name:'Inviter'};
  const buyer={id:900002,username:'buyer',first_name:'Buyer',photo_url:'https://t.me/i/userpic/320/buyer.jpg'};
  call('bootstrap',{user:inviter});
  call('bootstrap',{user:buyer,startParam:'ref_900001'});
  assert.equal(call('bootstrap',{user:inviter}).data.referrals[0].username,'buyer');
  assert.equal(call('bootstrap',{user:inviter}).data.referrals[0].photo_url,buyer.photo_url);
  assert.equal(call('bootstrap',{user:buyer}).data.referrals.length,0);
  call('settings',{});
  const settings=sheets.get('TinerEX Настройки');
  settings.rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
  assert.equal(call('admin_setting',{adminId:'6088315974',key:'CASHBACK_PERCENT',value:'2'}).ok,true);
  const create=(requestId)=>call('create',{user:buyer,requestId,asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,cryptoAmount:92}).data.order;
  const first=create('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa');
  assert.equal(first.cashback_florcoin_tenths,200);
  assert.equal(call('bootstrap',{user:buyer}).data.user.florcoin_balance_tenths,0);
  call('paid',{code:first.public_code,actorId:buyer.id,fileId:'photo-1'});
  assert.equal(call('decision',{code:first.public_code,adminId:'6088315974',approved:true}).ok,true);
  assert.equal(call('decision',{code:first.public_code,adminId:'1246079025',approved:true}).data.already,true);
  let state=call('bootstrap',{user:buyer}).data;
  assert.equal(state.user.florcoin_balance_tenths,200);
  assert.equal(state.rewardPending.length,1);
  assert.equal(call('bootstrap',{user:inviter}).data.user.florcoin_balance_tenths,100);
  assert.equal(call('bootstrap',{user:inviter}).data.referrals[0].referral_tinerex_tenths,100);
  assert.equal(call('case_open',{user:inviter,boxId:'daily',requestId:'11111111-1111-4111-8111-111111111111',roll:10}).data.opening.payment_method,'free');
  assert.equal(call('case_open',{user:inviter,boxId:'daily',requestId:'22222222-2222-4222-8222-222222222222',roll:50}).ok,false);
  assert.equal(call('case_status',{userId:inviter.id}).data.bonus_opens,0);
  assert.equal(call('reward_seen',{code:first.public_code,actorId:buyer.id}).ok,true);
  assert.equal(call('bootstrap',{user:buyer}).data.rewardPending.length,0);
  const second=create('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
  call('paid',{code:second.public_code,actorId:buyer.id,fileId:'photo-2'});
  call('decision',{code:second.public_code,adminId:'1246079025',approved:true});
  state=call('bootstrap',{user:buyer}).data;
  assert.equal(state.user.florcoin_balance_tenths,400);
  assert.equal(call('bootstrap',{user:inviter}).data.user.florcoin_balance_tenths,100);
});

test('live box ledger spends Tinerex once, enforces daily cooldown, and reserves withdrawals',()=>{
  const {call,sheets}=backend();
  const user={id:777001,username:'box_owner',first_name:'Box'};
  call('bootstrap',{user});call('settings',{});
  call('case_status',{userId:user.id});
  sheets.get('TinerEX Открытия бокса').rows.push(['100001',String(user.id),'legacy-opening','spark','NIKO',10000000,'legacy',0,'credited','2026-01-01T00:00:00.000Z']);
  sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
  const order=call('create',{user,requestId:'cccccccc-cccc-4ccc-cccc-cccccccccccc',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:1000,cryptoAmount:925}).data.order;
  call('paid',{code:order.public_code,actorId:user.id,fileId:'photo'});
  call('decision',{code:order.public_code,adminId:'6088315974',approved:true});
  assert.equal(call('case_status',{userId:user.id}).data.florcoin_balance_tenths,2000);
  const first=call('case_open',{user,boxId:'daily',requestId:'dddddddd-dddd-4ddd-dddd-dddddddddddd',roll:0});
  assert.equal(first.data.opening.prize_asset,'GRAM');
  assert.equal(first.data.opening.prize_amount,'0.0001');
  assert.match(first.data.opening.created_at,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  assert.equal(first.data.opening.payment_method,'free');
  assert.equal(first.data.status.prize_balances.NIKO,10);
  assert.equal(call('case_open',{user,boxId:'daily',requestId:'eeeeeeee-eeee-4eee-eeee-eeeeeeeeeeee',roll:0}).ok,false);
  const paid=call('case_open',{user,boxId:'spark',requestId:'ffffffff-ffff-4fff-ffff-ffffffffffff',roll:0});
  assert.equal(paid.data.opening.payment_method,'tinerex');
  assert.equal(paid.data.status.florcoin_balance_tenths,1500);
  assert.equal(call('case_open',{user,boxId:'spark',requestId:'ffffffff-ffff-4fff-ffff-ffffffffffff',roll:99}).data.opening.id,paid.data.opening.id);
  assert.equal(call('case_status',{userId:user.id}).data.florcoin_balance_tenths,1500);
  const secondOrder=call('create',{user,requestId:'33333333-3333-4333-8333-333333333333',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:1000,cryptoAmount:925}).data.order;
  call('paid',{code:secondOrder.public_code,actorId:user.id,fileId:'photo-2'});
  call('decision',{code:secondOrder.public_code,adminId:'6088315974',approved:true});
  assert.equal(call('case_open',{user,boxId:'pulse',requestId:'44444444-4444-4444-8444-444444444444',roll:50}).data.opening.prize_asset,'GRAM');
  assert.equal(call('case_open',{user,boxId:'legend',requestId:'55555555-5555-4555-8555-555555555555',roll:99}).data.opening.prize_asset,'GRAM');
  assert.equal(call('case_status',{userId:user.id}).data.florcoin_balance_tenths,0);
  assert.equal(call('case_minimums',{adminId:'6088315974',minimums:{NIKO:'5',DOGS:'1',GRAM:'0.001'}}).ok,true);
  const address='UQ'+'a'.repeat(46);
  const withdrawal=call('case_withdraw',{userId:user.id,asset:'NIKO',address});
  assert.equal(withdrawal.data.withdrawal.amount,'10');
  assert.equal(withdrawal.data.status.prize_balances.NIKO,0);
  assert.equal(call('case_finish_withdrawal',{adminId:'1246079025',id:withdrawal.data.withdrawal.id,result:'rejected'}).data.withdrawal.status,'rejected');
  assert.equal(call('case_status',{userId:user.id}).data.prize_balances.NIKO,10);
  assert.equal(call('case_finish_withdrawal',{adminId:'6088315974',id:withdrawal.data.withdrawal.id,result:'delivered'}).ok,false);
  const second=call('case_withdraw',{userId:user.id,asset:'NIKO',address});
  assert.equal(call('case_finish_withdrawal',{adminId:'6088315974',id:second.data.withdrawal.id,result:'delivered'}).data.withdrawal.status,'delivered');
  assert.equal(call('case_status',{userId:user.id}).data.prize_balances.NIKO,0);
});

test('broadcast requires an admin test, snapshots all users, leases recipients and settles once',()=>{
  const {call,sheets}=backend(),adminId='6088315974';
  call('bootstrap',{user:{id:111111,first_name:'One'}});
  call('bootstrap',{user:{id:222222,first_name:'Two'}});
  assert.equal(call('broadcast_test',{adminId:'1',id:'draft',text:'Hi'}).ok,false);
  assert.equal(call('broadcast_start',{adminId,id:'unknown'}).ok,false);
  assert.equal(call('broadcast_test',{adminId,id:'draft',text:'=Привет 💙',photoId:'photo'}).ok,true);
  assert.equal(call('broadcast_start',{adminId:'1246079025',id:'draft'}).ok,false);
  assert.equal(call('broadcast_start',{adminId,id:'draft'}).data.total,2);
  assert.equal(call('broadcast_start',{adminId,id:'draft'}).data.total,2);
  assert.equal(sheets.get('TinerEX Получатели рассылки').rows.length,3);
  const batch=call('broadcast_batch',{}).data;
  assert.equal(batch.text,'=Привет 💙');
  assert.equal(batch.items.length,2);
  assert.equal(call('broadcast_batch',{}).data.items.length,0);
  const item=batch.items[0];
  call('broadcast_settle',{items:[{...item,status:'sent'}]});
  call('broadcast_settle',{items:[{...item,status:'failed'}]});
  call('broadcast_settle',{items:[{...batch.items[1],status:'failed',error:'blocked'}]});
  call('broadcast_batch',{});
  const status=call('broadcast_status',{adminId,id:'draft'}).data;
  assert.equal(status.status,'completed');assert.equal(status.sent,1);assert.equal(status.failed,1);
});

test('new referral gives 10 Tinerex once, preserves legacy rewards and follows sheet edits',()=>{
 const {call,sheets}=backend(),owner={id:700001},friend={id:700002};
 call('bootstrap',{user:owner});
 call('bootstrap',{user:friend,startParam:'ref_700001'});
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,100);
 call('bootstrap',{user:friend,startParam:'ref_700001'});
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,100);
 const users=sheets.get('TinerEX Пользователи').rows;
 users[1][5]=100;
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,1000);
 call('bootstrap',{user:{id:700003},startParam:'ref_700003'});
 assert.equal(call('case_status',{userId:700003}).data.florcoin_balance_tenths,0);
 call('bootstrap',{user:{id:700004}});
 call('bootstrap',{user:{id:700004},startParam:'ref_700001'});
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,1000);
 users[1][5]=100;
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,1000);
 users[2][9]=0;users[2][6]=1;users[1][7]=1;
 assert.equal(call('case_status',{userId:owner.id}).data.bonus_opens,1);
 assert.equal(call('case_status',{userId:owner.id}).data.florcoin_balance_tenths,900);
});

test('daily reminder is claimed once after cooldown and invalidated by a new free opening',()=>{
 const {call,sheets}=backend(),user={id:888001};
 call('bootstrap',{user});
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
 const opening=call('case_open',{user,boxId:'daily',requestId:'11111111-aaaa-4111-8111-111111111111',roll:0});
 assert.equal(opening.ok,true);
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
 const rows=sheets.get('TinerEX Открытия бокса').rows;
 rows[1][9]=new Date(Date.now()-86400001).toISOString();
 const first=call('case_reminder_batch',{}).data.items[0];
 assert.ok(first);
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
 assert.equal(call('case_reminder_check',first).data.valid,true);
 call('case_reminder_settle',{...first,status:'sent'});
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
 const second=call('case_open',{user,boxId:'daily',requestId:'22222222-aaaa-4222-8222-222222222222',roll:0});
 assert.equal(second.ok,true);
 rows[2][9]=new Date(Date.now()-86400001).toISOString();
 const reminder=call('case_reminder_batch',{}).data.items[0];
 assert.ok(reminder);assert.notEqual(reminder.cycle,first.cycle);
 call('case_open',{user,boxId:'daily',requestId:'33333333-aaaa-4333-8333-333333333333',roll:0});
 assert.equal(call('case_reminder_check',reminder).data.valid,false);
 call('case_reminder_settle',{...reminder,status:'sent'});
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
});

test('reminder retries rate limits but never resends a blocked or ambiguous cycle',()=>{
 const {call,sheets}=backend(),user={id:888002};
 call('bootstrap',{user});
 call('case_open',{user,boxId:'daily',requestId:'11111111-bbbb-4111-8111-111111111111',roll:0});
 sheets.get('TinerEX Открытия бокса').rows[1][9]=new Date(Date.now()-86400001).toISOString();
 const first=call('case_reminder_batch',{}).data.items[0];
 call('case_reminder_settle',{...first,status:'pending',retryAt:Date.now()+60000});
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
 sheets.get('TinerEX Напоминания').rows[1][5]=0;
 const retry=call('case_reminder_batch',{}).data.items[0];
 assert.ok(retry);assert.notEqual(retry.token,first.token);
 call('case_reminder_settle',{...first,status:'sent'});
 assert.equal(call('case_reminder_check',retry).data.valid,true);
 call('case_reminder_settle',{...retry,status:'failed'});
 assert.equal(call('case_reminder_batch',{}).data.items.length,0);
});

test('only accepted receipts enter order sheet, draft survives retries and archive keeps old codes',()=>{
 const {call,sheets}=backend(),user={id:123009};
 call('bootstrap',{user});call('settings',{});
 sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
 const input={user,requestId:'99999999-aaaa-4999-8999-999999999999',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,cryptoAmount:92};
 const created=call('create',input).data.order,code=created.public_code;
 const draft=sheets.get('TinerEX Черновики'),main=sheets.get('TinerEX Заявки');
 assert.equal(main.rows.length,1);assert.equal(draft.rows.length,2);assert.equal(draft.hidden,true);
 assert.equal(call('paid',{code,actorId:user.id,fileId:''}).ok,false);
 assert.equal(main.rows.length,1);
 assert.equal(call('paid',{code,actorId:111,fileId:'photo'}).ok,false);
 // Simulate an old pending-payment order in the main sheet.
 main.rows.push(draft.rows[1]);draft.rows.splice(1,1);
 assert.equal(call('archive_unpaid',{adminId:'111'}).ok,false);
 assert.equal(call('archive_unpaid',{adminId:'6088315974'}).data.moved,1);
 assert.equal(main.rows.length,1);assert.equal(draft.rows.length,2);
 assert.equal(call('order',{code,actorId:user.id}).data.order.public_code,code);
 assert.equal(call('paid',{code,actorId:user.id,fileId:'photo'}).data.order.status,'waiting_admin');
 assert.equal(main.rows.length,2);assert.equal(draft.rows.length,1);
 assert.equal(main.rows[1][12],'photo');
 assert.equal(call('paid',{code,actorId:user.id,fileId:'photo'}).data.already,true);
 assert.equal(main.rows.length,2);
 assert.equal(call('create',input).data.order.status,'waiting_admin');
 assert.equal(call('bootstrap',{user}).data.orders.length,1);
});

test('a client can cancel only their unpaid draft, with receipt/cancellation races serialized',()=>{
 const {call,sheets}=backend(),user={id:123010};
 call('bootstrap',{user});call('settings',{});
 sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
 const input={user,requestId:'88888888-aaaa-4888-8888-888888888888',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,cryptoAmount:92};
 const code=call('create',input).data.order.id;
 assert.equal(call('cancel',{code,actorId:999}).ok,false);
 assert.equal(call('cancel',{code,actorId:user.id}).data.order.status,'cancelled');
 assert.equal(call('cancel',{code,actorId:user.id}).data.already,true);
 assert.equal(call('paid',{code,actorId:user.id,fileId:'photo'}).ok,false);
 assert.equal(call('bootstrap',{user}).data.orders.length,0);
 assert.equal(sheets.get('TinerEX Заявки').rows.length,1);
 const second=call('create',{...input,requestId:'77777777-aaaa-4777-8777-777777777777'}).data.order.id;
 assert.equal(call('paid',{code:second,actorId:user.id,fileId:'photo'}).ok,true);
 assert.equal(call('cancel',{code:second,actorId:user.id}).ok,false);
 assert.equal(call('order',{code:second,actorId:user.id}).data.order.status,'waiting_admin');
});

test('fast opening response matches a fresh ledger read for each paid and free box',()=>{
 const {call,sheets}=backend(),user={id:123011};
 call('bootstrap',{user});call('settings',{});
 const users=sheets.get('TinerEX Пользователи');users.rows.find(row=>String(row[0])===String(user.id))[5]=1000;
 const requests=['11111111-aaaa-4111-8111-111111111111','22222222-aaaa-4222-8222-222222222222','33333333-aaaa-4333-8333-333333333333','44444444-aaaa-4444-8444-444444444444'];
 for(const [index,boxId] of ['daily','spark','pulse','legend'].entries()) {
  const result=call('case_open',{user,boxId,requestId:requests[index],roll:index*30});
  assert.equal(result.ok,true,JSON.stringify(result));
  const fresh=call('case_status',{userId:user.id}).data;
  const withoutTime=({server_now,...rest})=>rest;
  assert.deepEqual(withoutTime(result.data.status),withoutTime(fresh));
  const replay=call('case_open',{user,boxId,requestId:requests[index],roll:99});
  assert.equal(replay.data.opening.id,result.data.opening.id);
  assert.deepEqual(withoutTime(replay.data.status),withoutTime(fresh));
 }
});

test('all new boxes award only tiny GRAM amounts while old pools and rewards remain intact',()=>{
 const {call,sheets}=backend(),adminId='6088315974';
 call('settings',{});
 sheets.get('TinerEX Настройки').rows.push(['CASE_POOL_DAILY',JSON.stringify([{asset:'NIKO',amount:'5',weight:45},{asset:'DOGS',amount:'1',weight:40},{asset:'GRAM',amount:'0.001',weight:15}])]);
 const config=call('case_admin',{adminId}).data;
 for(const pool of Object.values(config.pools)) {
  assert.equal(pool.length,3);assert.equal(pool.reduce((sum,item)=>sum+item.weight,0),100);
  assert.ok(pool.every(item=>item.asset==='GRAM' && Number(item.amount)>=0.0001 && Number(item.amount)<=0.001));
 }
 assert.ok(sheets.get('TinerEX Настройки').rows.some(row=>row[0]==='CASE_POOL_DAILY'));
 for(const boxId of ['daily','spark','pulse','legend']) for(const [index,roll]of [0,79,80,94,95,99].entries()) {
  const user={id:880000+['daily','spark','pulse','legend'].indexOf(boxId)*10+index};
  call('bootstrap',{user});sheets.get('TinerEX Пользователи').rows.find(row=>String(row[0])===String(user.id))[5]=1000;
  const result=call('case_open',{user,boxId,requestId:crypto.randomUUID(),roll});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.data.opening.prize_asset,'GRAM');
  assert.equal(result.data.opening.prize_amount,roll<80?'0.0001':roll<95?'0.0005':'0.001');
 }
 const pool=config.pools.daily;
 assert.equal(call('case_prizes',{adminId,boxId:'daily',prizes:pool.map((item,index)=>index?item:{...item,asset:'NIKO'})}).ok,false);
 assert.equal(call('case_prizes',{adminId,boxId:'daily',prizes:pool.map((item,index)=>index?item:{...item,asset:'GIFT_ROCKET'})}).ok,false);
 assert.equal(call('case_prizes',{adminId,boxId:'daily',prizes:pool.map((item,index)=>index?item:{...item,amount:'0.01'})}).ok,false);
 assert.equal(call('case_prizes',{adminId,boxId:'daily',prizes:pool}).ok,true);
});

test('gift reserve uses 20% of actual positive profit once and keeps customer finances private',()=>{
  const {call,sheets}=backend();
  const adminId='6088315974',user={id:887001,username:'gift_client',first_name:'Client'};
  call('bootstrap',{user});call('settings',{});
  sheets.get('TinerEX Настройки').rows.find(row=>row[0]==='MY_BANK_CARD')[1]='1234567890123456';
  const create=(requestId,uahAmount=78)=>call('create',{user,requestId,asset:'STARS',network:'TELEGRAM',recipient:'@gift_client',uahAmount,cryptoAmount:100}).data.order;
  const order=create('11111111-1111-4111-8111-111111111111');
  const cost={adminId,code:order.public_code,purchaseUah:'60',feesUah:'1'};
  assert.equal(call('gift_accounting',cost).ok,false);
  call('paid',{code:order.public_code,actorId:user.id,fileId:'receipt'});
  assert.equal(call('gift_accounting',cost).ok,false);
  call('decision',{code:order.public_code,adminId,approved:true});
  assert.equal(call('gift_admin',{adminId,userId:user.id}).data.customer_balance_kopecks,0);
  assert.equal(call('gift_admin',{adminId}).data.pending,1);
  assert.equal(call('gift_accounting',{...cost,adminId:user.id}).ok,false);
  for(const invalid of [undefined,'','-1','1.001','Infinity']) assert.equal(call('gift_accounting',{...cost,feesUah:invalid}).ok,false);
  const result=call('gift_accounting',cost);
  assert.equal(result.ok,true);assert.equal(result.data.profit_kopecks,1700);assert.equal(result.data.gift_kopecks,340);
  assert.equal(call('gift_accounting',{...cost,adminId:'1246079025'}).data.already,true);
  assert.equal(call('gift_accounting',{...cost,purchaseUah:'0'}).ok,false);
  assert.equal(sheets.get('TinerEX Подарочный фонд').rows.length,2);
  let state=call('bootstrap',{user}).data;
  assert.equal(state.user.gift_wallet,undefined);
  assert.equal(call('gift_admin',{adminId,userId:user.id}).data.customer_balance_kopecks,340);
  assert.equal(call('bootstrap',{user:{id:887002,first_name:'Other'}}).data.user.gift_wallet,undefined);
  assert.equal(call('gift_admin',{adminId}).data.pending,0);
  assert.equal(call('gift_admin',{adminId:user.id}).ok,false);
  const loss=create('22222222-2222-4222-8222-222222222222');
  call('paid',{code:loss.public_code,actorId:user.id,fileId:'receipt'});
  call('decision',{code:loss.public_code,adminId,approved:true});
  const losing=call('gift_accounting',{adminId,code:loss.public_code,purchaseUah:'80',feesUah:'1'}).data;
  assert.equal(losing.profit_kopecks,-300);assert.equal(losing.gift_kopecks,0);
  assert.equal(call('gift_admin',{adminId,userId:user.id}).data.customer_balance_kopecks,340);
  const rounding=create('33333333-3333-4333-8333-333333333333',78.01);
  call('paid',{code:rounding.public_code,actorId:user.id,fileId:'receipt'});
  call('decision',{code:rounding.public_code,adminId,approved:true});
  assert.equal(call('gift_accounting',{adminId,code:rounding.public_code,purchaseUah:'78',feesUah:'0'}).data.gift_kopecks,0);
});

test('surprise gifts use exactly ten of 100 rolls and the 20/30/50/100 UAH tiers',()=>{
  const {call,sheets}=backend();let counter=0;
  function open(balance,giftRoll=0,giftPick=0,boxId='daily') {
    const user={id:980000+(++counter),first_name:'Surprise'};call('bootstrap',{user});
    const row=sheets.get('TinerEX Пользователи').rows.find(row=>String(row[0])===String(user.id));row[12]=balance;
    if(boxId!=='daily') row[5]=1000;
    const requestId=`${String(counter).padStart(8,'0')}-1111-4111-8111-111111111111`;
    const response=call('case_open',{user,requestId,boxId,roll:0,giftRoll,giftPick});assert.equal(response.ok,true);
    return {user,row,requestId,result:response.data};
  }
  assert.equal(open(14.99).result.opening.prize_asset,'GRAM');
  const noGift=open(15,10);assert.equal(noGift.result.opening.prize_asset,'GRAM');assert.equal(noGift.row[12],15);
  assert.equal(open(20,0,0).result.opening.gift_id,'heart');
  assert.equal(open(25.49,9,1).result.opening.gift_id,'bear');
  assert.equal(open(30,0,0).result.opening.gift_id,'rose');
  assert.equal(open(49.99,9,1).result.opening.gift_id,'giftbox');
  assert.equal(open(50,0,3).result.opening.gift_id,'bouquet');
  assert.equal(open(100,0,2).result.opening.gift_id,'cup');
  assert.equal(open(50,0,0).result.opening.gift_id,'cake');
  assert.equal(open(99.99,0,2).result.opening.gift_id,'champagne');
  assert.equal(open(100,0,0).result.opening.gift_id,'ring');
  assert.equal(open(150,0,1).result.opening.gift_id,'diamond');
  for(const [id,remaining] of [['spark',9500],['pulse',9000],['legend',7500]]) {
    const paid=open(150,0,0,id);assert.equal(paid.result.opening.prize_asset,'GIFT');assert.equal(paid.result.opening.payment_method,'tinerex');assert.equal(paid.result.status.florcoin_balance_tenths,remaining);assert.equal(paid.row[12],50);
    const replay=call('case_open',{user:paid.user,requestId:paid.requestId,boxId:id,roll:0,giftRoll:0,giftPick:0});assert.equal(replay.data.replayed,true);assert.equal(replay.data.status.florcoin_balance_tenths,remaining);assert.equal(paid.row[12],50);
  }
  let gifts=0;for(let roll=0;roll<100;roll++) if(open(100,roll).result.opening.prize_asset==='GIFT') gifts++;
  assert.equal(gifts,10);
  const first=open(55,0,0);assert.equal(first.row[12],5);
  assert.equal(first.result.status.prize_balances.GRAM,0);
  const replay=call('case_open',{user:first.user,requestId:first.requestId,boxId:'daily',roll:99,giftRoll:99,giftPick:5});
  assert.equal(replay.data.replayed,true);assert.equal(replay.data.opening.id,first.result.opening.id);assert.equal(first.row[12],5);
  const fresh=call('case_status',{userId:first.user.id}).data;
  assert.deepEqual(fresh.prize_balances,first.result.status.prize_balances);
  const publicData=call('bootstrap',{user:first.user}).data;
  assert.equal(publicData.user.gift_wallet,undefined);assert.equal(publicData.user.gift_balance,undefined);
  assert.equal(publicData.orders.some(row=>'reserve_kopecks' in row),false);
});

test('gift settlement enforces reservation, refunds unused money once and allows safe table edits',()=>{
  const {call,sheets}=backend(),adminId='6088315974',user={id:990001,first_name:'Gift'};
  call('bootstrap',{user});const customer=sheets.get('TinerEX Пользователи').rows[1];customer[12]=55;
  const opened=call('case_open',{user,requestId:'11111111-1111-4111-8111-111111111111',boxId:'daily',roll:0,giftRoll:0,giftPick:0}).data;
  const code=opened.opening.id;assert.equal(customer[12],5);
  assert.equal(call('inventory_withdraw',{actorId:user.id,code}).ok,true);
  assert.equal(call('gift_finish',{adminId:user.id,code,result:'delivered',actualCostUah:'37.50'}).ok,false);
  for(const actualCostUah of ['51','0','-1']) assert.equal(call('gift_finish',{adminId,code,result:'delivered',actualCostUah}).ok,false);
  assert.equal(customer[12],5);
  const delivered=call('gift_finish',{adminId,code,result:'delivered',actualCostUah:'37.50'});
  assert.equal(delivered.data.opening.status,'gift_delivered');assert.equal(customer[12],17.5);
  assert.equal(call('gift_finish',{adminId:'1246079025',code,result:'delivered',actualCostUah:'37.50'}).data.already,true);
  assert.equal(customer[12],17.5);
  assert.equal(call('gift_finish',{adminId,code,result:'rejected',reason:'Already sent'}).ok,false);
  customer[12]=100;
  sheets.get('TinerEX Открытия бокса').rows[1][9]=new Date(Date.now()-86400001).toISOString();
  const next=call('case_open',{user,requestId:'22222222-2222-4222-8222-222222222222',boxId:'daily',roll:0,giftRoll:0,giftPick:1}).data;
  assert.equal(next.opening.gift_id,'diamond');assert.equal(customer[12],0);
  assert.equal(call('inventory_withdraw',{actorId:user.id,code:next.opening.id}).ok,true);
  assert.equal(call('gift_finish',{adminId,code:next.opening.id,result:'rejected',reason:''}).ok,false);
  assert.equal(call('gift_finish',{adminId,code:next.opening.id,result:'rejected',reason:'Gift unavailable'}).data.opening.status,'gift_rejected');
  assert.equal(customer[12],100);
  assert.equal(call('gift_finish',{adminId,code:next.opening.id,result:'rejected',reason:'Gift unavailable'}).data.already,true);
  assert.equal(customer[12],100);
});

test('gift notifications are leased, retry failures and stop after delivery',()=>{
  const {call,sheets}=backend(),adminId='6088315974',user={id:990002,first_name:'Gift'};
  call('bootstrap',{user});sheets.get('TinerEX Пользователи').rows[1][12]=20;
  const {opening}=call('case_open',{user,requestId:'11111111-1111-4111-8111-111111111111',boxId:'daily',roll:0,giftRoll:0,giftPick:0}).data;
  const payload={adminId,code:opening.id};
  assert.equal(call('inventory_withdraw',{actorId:user.id,code:opening.id}).ok,true);
  assert.equal(call('gift_notify_claim',{...payload,adminId:user.id}).ok,false);
  assert.equal(call('gift_notify_claim',payload).data.claims.length,1);
  assert.equal(call('gift_notify_claim',payload).data.claims.length,0);
  call('gift_notify_settle',{...payload,sent:false});
  assert.equal(call('gift_notify_claim',payload).data.claims.length,1);
  call('gift_notify_settle',{...payload,sent:true});
  assert.equal(call('gift_notify_claim',payload).data.claims.length,0);
  assert.equal(call('gift_admin',{adminId}).data.claims[0].reserve_kopecks,2000);
});

test('gifts also work for bonus openings and never bypass paid-case costs',()=>{
  const {call,sheets}=backend(),user={id:990003,first_name:'All cases'};
  call('bootstrap',{user});const row=sheets.get('TinerEX Пользователи').rows[1];row[12]=100;
  const blocked=call('case_open',{user,requestId:'11111111-1111-4111-8111-111111111111',boxId:'spark',roll:0,giftRoll:0,giftPick:0});
  assert.equal(blocked.ok,false);assert.equal(row[12],100);
  const free=call('case_open',{user,requestId:'22222222-2222-4222-8222-222222222222',boxId:'daily',roll:0,giftRoll:99,giftPick:0});
  assert.equal(free.data.opening.prize_asset,'GRAM');assert.equal(row[12],100);
  row[7]=1;
  const bonus=call('case_open',{user,requestId:'33333333-3333-4333-8333-333333333333',boxId:'daily',roll:0,giftRoll:0,giftPick:1});
  assert.equal(bonus.ok,true);assert.equal(bonus.data.opening.gift_id,'diamond');assert.equal(bonus.data.opening.payment_method,'referral');
  assert.equal(bonus.data.status.bonus_opens,0);assert.equal(bonus.data.status.next_free_at,free.data.status.next_free_at);assert.equal(row[12],0);
});

function inventoryFixture(balance=100,pick=2) {
  const fixture=backend(),{call,sheets}=fixture,user={id:991111,username:'inventory_test',first_name:'Inventory'};
  call('bootstrap',{user});const customer=sheets.get('TinerEX Пользователи').rows[1];customer[12]=balance;
  const opened=call('case_open',{user,boxId:'daily',requestId:crypto.randomUUID(),roll:0,giftRoll:0,giftPick:pick});
  assert.equal(opened.ok,true);
  return {...fixture,user,customer,opening:opened.data.opening};
}

test('a won gift stays in inventory without an admin request or notification',()=>{
  const {call,user,opening,customer}=inventoryFixture();
  assert.equal(opening.status,'gift_inventory');assert.equal(opening.gift_id,'cup');
  assert.equal(customer[12],0);
  assert.equal(call('case_status',{userId:user.id}).data.inventory[0].id,opening.id);
  assert.equal(call('gift_admin',{adminId:'6088315974'}).data.claims.length,0);
  assert.equal(call('notify_claim',{}).data.items.length,0);
  assert.equal(call('gift_finish',{adminId:'6088315974',code:opening.id,result:'delivered',actualCostUah:80}).ok,false);
});

test('selling each gift credits exactly its Stars price in Tinerex, once',()=>{
  for(const [balance,pick,gift,price] of [[20,0,'heart',15],[20,1,'bear',15],[30,0,'rose',25],[30,1,'giftbox',25],[50,0,'cake',50],[50,1,'rocket',50],[50,2,'champagne',50],[50,3,'bouquet',50],[100,0,'ring',100],[100,1,'diamond',100],[100,2,'cup',100]]) {
    const {call,user,opening,customer}=inventoryFixture(balance,pick);
    assert.equal(opening.gift_id,gift);assert.equal(opening.sell_tinerex_tenths,price*10);
    const sold=call('inventory_sell',{actorId:user.id,code:opening.id,amount:999999});
    assert.equal(sold.ok,true);assert.equal(sold.data.opening.status,'gift_sold');
    assert.equal(sold.data.status.florcoin_balance_tenths,price*10);assert.equal(customer[5],price);
    assert.equal(sold.data.status.inventory.length,0);
    const repeated=call('inventory_sell',{actorId:user.id,code:opening.id});
    assert.equal(repeated.data.already,true);assert.equal(repeated.data.status.florcoin_balance_tenths,price*10);
    assert.equal(call('inventory_withdraw',{actorId:user.id,code:opening.id}).ok,false);
    assert.equal(call('notify_claim',{}).data.items.length,0);
  }
});

test('only the gift owner may sell or withdraw; withdrawal prevents selling and acknowledges the client once',()=>{
  const {call,user,opening,customer}=inventoryFixture();
  for(const action of ['inventory_sell','inventory_withdraw']) assert.equal(call(action,{actorId:'991112',code:opening.id}).ok,false);
  assert.equal(call('inventory_sell',{actorId:user.id,code:'000000'}).ok,false);
  const result=call('inventory_withdraw',{actorId:user.id,code:opening.id,recipient:'@someone_else'});
  assert.equal(result.data.opening.status,'gift_pending');assert.equal(customer[5],0);
  assert.equal(result.data.status.inventory[0].status,'gift_pending');
  assert.equal(call('inventory_sell',{actorId:user.id,code:opening.id}).ok,false);
  assert.equal(call('inventory_withdraw',{actorId:user.id,code:opening.id}).data.already,true);
  const messages=call('notify_claim',{}).data.items;
  assert.deepEqual(messages.map(item=>item.body.chat_id),[String(user.id)]);
  assert.ok(messages.every(item=>item.body.text.includes('Отправляем подарок')&&!item.body.text.includes('someone_else')));
  assert.equal(call('notify_claim',{}).data.items.length,0);
});

test('sale recovers once after the gift row is committed but the balance write fails',()=>{
  const {call,sheets,user,opening,customer}=inventoryFixture();
  const sheet=sheets.get('TinerEX Пользователи'),range=sheet.getRange;let fail=true;
  sheet.getRange=function(...args){const r=range.apply(this,args);if(args[1]===6 && fail)r.setValues=()=>{fail=false;throw new Error('interrupted sale credit');};return r;};
  assert.equal(call('inventory_sell',{actorId:user.id,code:opening.id}).ok,false);
  assert.equal(sheets.get('TinerEX Открытия бокса').rows[1][8],'gift_sold');assert.equal(customer[5],0);
  assert.equal(call('bootstrap',{user}).data.user.florcoin_balance_tenths,1000);
  assert.equal(call('inventory_sell',{actorId:user.id,code:opening.id}).data.status.florcoin_balance_tenths,1000);
  customer[5]=250;
  assert.equal(call('bootstrap',{user}).data.user.florcoin_balance_tenths,2500);
});

test('inventory survives history truncation and reserves the gift fund until the final choice',()=>{
  const {call,sheets,user,opening,customer}=inventoryFixture(30,0);customer[7]=40;
  for(let i=0;i<35;i++) assert.equal(call('case_open',{user,boxId:'daily',requestId:crypto.randomUUID(),roll:99,giftRoll:99,giftPick:0}).ok,true);
  const status=call('case_status',{userId:user.id}).data;
  assert.equal(status.history.length,30);assert.equal(status.history.some(item=>item.id===opening.id),false);
  assert.equal(status.inventory.length,1);assert.equal(status.inventory[0].id,opening.id);assert.equal(customer[12],0);
  assert.equal(call('inventory_sell',{actorId:user.id,code:opening.id}).ok,true);assert.equal(customer[12],0);
});

test('owner topups validate amount, expiry, single checkout and durable charge replay without Tinerex credit',()=>{
  const {call,sheets}=backend(),owner='6088315974',payload='topup:123:'+ 'a'.repeat(28);
  const create={actorId:owner,key:'123',payload,amount:15};
  assert.equal(call('stars_topup_create',{...create,actorId:'1246079025'}).ok,false);
  assert.equal(call('stars_topup_create',create).ok,true);
  assert.equal(call('stars_topup_create',create).data.already,true);
  assert.equal(call('stars_topup_check',{actorId:owner,payload,amount:14,queryId:'q1'}).ok,false);
  assert.equal(call('stars_topup_check',{actorId:owner,payload,amount:15,queryId:'q1'}).ok,true);
  assert.equal(call('stars_topup_check',{actorId:owner,payload,amount:15,queryId:'q2'}).ok,false);
  const paid={actorId:owner,payload,amount:15,chargeId:'telegram-charge'};
  assert.equal(call('stars_topup_paid',paid).data.already,false);
  assert.equal(call('stars_topup_paid',paid).data.already,true);
  assert.equal(call('stars_topup_paid',{...paid,chargeId:'another'}).ok,false);
  assert.equal(call('stars_topup_check',{actorId:owner,payload,amount:15,queryId:'q1'}).ok,false);
  assert.equal(sheets.get('TinerEX Пользователи'),undefined);
  const p2='topup:124:'+'b'.repeat(28);call('stars_topup_create',{actorId:owner,key:'124',payload:p2,amount:1});
  sheets.get('TinerEX Пополнения Stars').rows[2][4]=Date.now()-3600001;
  assert.equal(call('stars_topup_check',{actorId:owner,payload:p2,amount:1,queryId:'expired'}).ok,false);
});
function readyGiftSend(){
  const f=inventoryFixture(20,0),adminId='6088315974',code=f.opening.id,token=crypto.randomUUID();
  f.call('inventory_withdraw',{actorId:f.user.id,code});f.call('operator_claim',{adminId,kind:'gift',code});
  const info=f.call('stars_gift_info',{adminId,code}).data;
  return {...f,adminId,code,token,info,prepare:()=>f.call('stars_gift_prepare',{adminId,code,token,telegramGiftId:info.telegram_gift_id,stars:info.stars})};
}
test('gift sending requires owner, stored catalog, fresh confirmation and locks concurrent delivery/cancellation',()=>{
  const f=readyGiftSend(),{call,code,token,adminId}=f;
  assert.equal(call('stars_gift_info',{adminId:'1246079025',code}).ok,false);
  assert.equal(call('stars_gift_prepare',{adminId,code,token,telegramGiftId:'bad',stars:15}).ok,false);
  assert.equal(f.prepare().ok,true);
  assert.equal(call('stars_gift_claim',{adminId,code,token:'wrong'}).ok,false);
  assert.equal(call('stars_gift_claim',{adminId,code,token}).data.canSend,true);
  assert.equal(call('stars_gift_claim',{adminId,code,token}).data.canSend,false);
  assert.equal(call('gift_finish',{adminId,code,result:'rejected',reason:'Cancellation'}).ok,false);
  assert.equal(call('operator_release',{adminId,kind:'gift',code}).ok,false);
  assert.equal(call('stars_gift_cancel',{adminId,code,token}).ok,false);
  assert.equal(call('stars_gift_settle',{adminId,code,token,outcome:'uncertain'}).ok,true);
  assert.equal(f.prepare().ok,false);
  assert.equal(call('stars_gift_claim',{adminId,code,token}).data.state,'uncertain');
});
test('successful gift send retains the fixed tariff and recovers an interrupted final record without resending',()=>{
  const f=readyGiftSend(),{call,code,token,adminId,sheets,customer}=f;f.prepare();call('stars_gift_claim',{adminId,code,token});
  const giftSheet=sheets.get('TinerEX Открытия бокса'),getRange=giftSheet.getRange;let fail=true;
  giftSheet.getRange=function(...args){const r=getRange.apply(this,args);if(args[1]===9&&fail){r.setValues=()=>{fail=false;throw Error('interrupted record');};}return r;};
  assert.equal(call('stars_gift_settle',{adminId,code,token,outcome:'sent'}).ok,false);
  assert.equal(call('stars_gift_claim',{adminId,code,token}).data.canSend,false);
  assert.equal(call('stars_gift_settle',{adminId,code,token,outcome:'sent'}).ok,true);
  assert.equal(giftSheet.rows[1][8],'gift_delivered');assert.equal(giftSheet.rows[1][11],2000);assert.equal(customer[12],0);
  assert.equal(call('stars_gift_settle',{adminId,code,token,outcome:'sent'}).ok,true);assert.equal(customer[12],0);
});
test('definite gift rejection permits a new explicit confirmation, while stale/cancelled prompts cannot send',()=>{
  const f=readyGiftSend(),{call,code,token,adminId,sheets}=f;f.prepare();
  sheets.get('TinerEX Отправки подарков').rows[1][8]=Date.now()-300001;
  assert.equal(call('stars_gift_claim',{adminId,code,token}).ok,false);f.prepare();
  call('stars_gift_claim',{adminId,code,token});call('stars_gift_settle',{adminId,code,token,outcome:'failed'});
  assert.equal(f.prepare().ok,true);assert.equal(call('stars_gift_cancel',{adminId,code,token}).ok,true);
  assert.equal(call('stars_gift_claim',{adminId,code,token}).ok,false);
});

function automaticFixture(){
  const f=inventoryFixture(20,0),code=f.opening.id;f.call('inventory_withdraw',{actorId:f.user.id,code});
  const info=f.call('stars_auto_info',{code,actorId:f.user.id}).data;
  return {...f,code,info,claim:(token=crypto.randomUUID())=>f.call('stars_auto_claim',{code,actorId:f.user.id,token,telegramGiftId:info.telegram_gift_id,stars:info.stars})};
}
test('automatic delivery requires confirmed withdrawal, exact owner/catalog and only one durable claim',()=>{
  const fresh=inventoryFixture(20,0);assert.equal(fresh.call('stars_auto_info',{code:fresh.opening.id,actorId:fresh.user.id}).data.ready,undefined);
  const f=automaticFixture(),token=crypto.randomUUID();
  assert.equal(f.call('stars_auto_info',{code:f.code,actorId:'123'}).ok,false);
  assert.equal(f.call('stars_auto_claim',{code:f.code,actorId:f.user.id,token,telegramGiftId:'forged',stars:15}).ok,false);
  assert.equal(f.claim(token).data.canSend,true);assert.equal(f.claim().data.canSend,false);
  assert.equal(f.call('gift_finish',{code:f.code,adminId:'6088315974',result:'rejected',reason:'cancel'}).ok,false);
  assert.equal(f.call('stars_auto_settle',{code:f.code,token,outcome:'sent'}).ok,true);
  assert.equal(f.call('case_status',{userId:f.user.id}).data.inventory.length,0);
  assert.equal(f.call('inventory_withdraw',{code:f.code,actorId:f.user.id}).data.already,true);
});
test('insufficient Stars alerts both administrators once and keeps confirmed gift queued',()=>{
  const f=automaticFixture();const payload={code:f.code,actorId:f.user.id,error:'Недостаточно Stars: требуется 15, на балансе 0. /topup'};
  assert.equal(f.call('stars_auto_defer',payload).ok,true);
  let messages=f.call('notify_claim',{}).data.items;
  const admin=messages.filter(m=>['6088315974','1246079025'].includes(m.body.chat_id));assert.equal(admin.length,2);assert.ok(admin.every(m=>m.body.text.includes('требуется 15')));
  for(const m of messages)f.call('notify_settle',{id:m.id,lease:m.lease,status:'sent'});
  f.call('stars_auto_defer',payload);assert.equal(f.call('notify_claim',{}).data.items.length,0);
  assert.equal(f.call('stars_auto_queue',{}).data.items.length,0);
  f.sheets.get('TinerEX Отправки подарков').rows[1][11]=0;
  assert.equal(f.call('stars_auto_queue',{}).data.items.length,1);assert.equal(f.claim().data.canSend,true);
});
test('interrupted automatic send becomes uncertain and cannot resend; delivered ledger repairs without a send',()=>{
  const f=automaticFixture(),token=crypto.randomUUID();f.claim(token);
  const record=f.sheets.get('TinerEX Отправки подарков').rows[1];record[8]=Date.now()-130000;
  assert.equal(f.call('stars_auto_queue',{}).data.items.length,0);assert.equal(record[3],'uncertain');assert.equal(f.claim().data.canSend,false);
  const repair=automaticFixture(),t=crypto.randomUUID();repair.claim(t);const sheet=repair.sheets.get('TinerEX Открытия бокса'),range=sheet.getRange;let fail=true;
  sheet.getRange=function(...args){const r=range.apply(this,args);if(args[1]===9&&fail)r.setValues=()=>{fail=false;throw Error('interrupted');};return r;};
  assert.equal(repair.call('stars_auto_settle',{code:repair.code,token:t,outcome:'sent'}).ok,false);
  const info=repair.call('stars_auto_info',{code:repair.code,actorId:repair.user.id}).data;assert.equal(info.state,'sent');assert.equal(repair.claim().data.canSend,false);
  assert.equal(repair.call('stars_auto_settle',{code:repair.code,token:t,outcome:'sent'}).ok,true);
  assert.equal(repair.call('case_status',{userId:repair.user.id}).data.inventory.length,0);
});

test('production smoke gift is exactly one heart for the owner and touches no customer fund',()=>{
  const {call,sheets}=backend();call('bootstrap',{user:{id:6088315974,first_name:'Owner'}});
  assert.equal(call('stars_auto_owner_test',{actorId:'1246079025'}).ok,false);
  const first=call('stars_auto_owner_test',{actorId:'6088315974'}).data;
  assert.equal(call('stars_auto_owner_test',{actorId:'6088315974'}).data.code,first.code);
  const info=call('stars_auto_info',{actorId:'6088315974',code:first.code}).data;assert.equal(info.stars,15);
  const token=crypto.randomUUID();assert.equal(call('stars_auto_claim',{actorId:'6088315974',code:first.code,token,stars:15,telegramGiftId:info.telegram_gift_id}).data.canSend,true);
  assert.equal(call('stars_auto_settle',{code:first.code,token,outcome:'sent'}).ok,true);
  assert.equal(call('stars_auto_owner_test',{actorId:'6088315974'}).data.status,'gift_delivered');
  assert.equal(sheets.get('TinerEX Открытия бокса').rows.length,2);
});

test('owner inventory test grants one 15-Star heart without queuing or charging until client confirmation',()=>{
  const {call,sheets}=backend(),actorId='6088315974';call('bootstrap',{user:{id:Number(actorId),first_name:'Owner'}});
  const user=sheets.get('TinerEX Пользователи').rows[1];user[5]=123;user[12]=7;
  const before=call('case_status',{userId:actorId}).data;
  assert.equal(call('stars_auto_owner_inventory_test',{actorId:'1246079025'}).ok,false);
  const gift=call('stars_auto_owner_inventory_test',{actorId}).data;assert.equal(gift.status,'gift_inventory');
  assert.equal(call('stars_auto_owner_inventory_test',{actorId}).data.code,gift.code);
  assert.equal(call('stars_auto_queue',{}).data.items.length,0);
  assert.equal(call('notify_claim',{}).data.items.length,0);
  const status=call('case_status',{userId:actorId}).data;
  assert.equal(status.inventory.length,1);assert.equal(status.inventory[0].gift_stars,15);assert.equal(status.florcoin_balance_tenths,before.florcoin_balance_tenths);assert.equal(user[12],7);
  call('inventory_withdraw',{actorId,code:gift.code});
  assert.equal(call('stars_auto_queue',{}).data.items.length,1);
  const info=call('stars_auto_info',{actorId,code:gift.code}).data;
  assert.equal(call('stars_auto_claim',{actorId,code:gift.code,token:crypto.randomUUID(),stars:15,telegramGiftId:info.telegram_gift_id}).data.canSend,true);
  assert.equal(user[12],7);
});

test('gift delivery sends no duplicate success notice and suppresses old queued success messages',()=>{
  const f=automaticFixture(),token=crypto.randomUUID();f.claim(token);f.call('stars_auto_settle',{code:f.code,token,outcome:'sent'});
  assert.equal(f.call('notify_claim',{}).data.items.length,0);
  const outbox=f.sheets.get('TinerEX Уведомления');outbox.appendRow(['gift:'+f.code+':gift_delivered:'+f.user.id,String(f.user.id),'sendMessage',JSON.stringify({chat_id:String(f.user.id),text:'old success'}),'pending',0,'',0,0]);
  assert.equal(f.call('notify_claim',{}).data.items.length,0);assert.equal(outbox.rows[1][4],'suppressed');
  assert.equal(f.call('case_status',{userId:f.user.id}).data.history[0].status,'gift_delivered');
});

test('maintenance transaction guard blocks stale clients, permits both admins, and resumes on disable',()=>{
  const f=inventoryFixture(20,0),{call,user,opening}=f;
  assert.equal(call('maintenance_set',{adminId:user.id,enabled:true}).ok,false);
  assert.equal(call('maintenance_set',{adminId:'6088315974',enabled:'true'}).ok,false);
  assert.equal(call('maintenance_set',{adminId:'6088315974',enabled:true}).data.enabled,true);
  assert.equal(call('settings',{}).data.maintenance,true);
  for(const action of ['inventory_sell','inventory_withdraw'])assert.equal(call(action,{actorId:user.id,code:opening.id}).error,'MAINTENANCE');
  assert.equal(call('case_open',{user,boxId:'daily',requestId:crypto.randomUUID(),roll:50}).error,'MAINTENANCE');
  assert.equal(call('create',{user,requestId:crypto.randomUUID()}).error,'MAINTENANCE');
  assert.equal(call('paid',{actorId:user.id,code:'123456'}).error,'MAINTENANCE');
  for(const id of [6088315974,1246079025]){const admin={id,first_name:'Admin'};assert.equal(call('bootstrap',{user:admin}).ok,true);assert.equal(call('case_open',{user:admin,boxId:'daily',requestId:crypto.randomUUID(),roll:99,giftRoll:99,giftPick:0}).ok,true);}
  assert.equal(call('maintenance_set',{adminId:'1246079025',enabled:false}).data.enabled,false);
  assert.equal(call('inventory_sell',{actorId:user.id,code:opening.id}).ok,true);
});
