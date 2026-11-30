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
        appendRow(row){rows.push([...row]);},
        getRange(start,column,height,width){
          if(typeof start==='string') throw new Error('Unexpected A1 range');
          return {
            setNumberFormat(){return this;},
            getDisplayValues(){return Array.from({length:height},(_,offset)=>Array.from({length:width},(_,index)=>String(rows[start-1+offset]?.[column-1+index] ?? '')));},
            getValues(){return Array.from({length:height},(_,offset)=>Array.from({length:width},(_,index)=>rows[start-1+offset]?.[column-1+index] ?? ''));},
            setValues(values){values.forEach((row,offset)=>{if(!rows[start-1+offset]) rows[start-1+offset]=[];row.forEach((value,index)=>{rows[start-1+offset][column-1+index]=value;});});return this;}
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
    Utilities:{computeHmacSha256Signature:(value,key)=>[...crypto.createHmac('sha256',key).update(value).digest()],base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString('base64url')},
    ContentService:{MimeType:{JSON:'json'},createTextOutput(text){return {text,setMimeType(){return this;}};}},
    console,Date,JSON,Math,Map,Set,Number,String,Array,Object,RegExp
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('google-apps-script/Code.gs','utf8'),context);
  vm.runInContext(fs.readFileSync('google-apps-script/PagesBackend.gs','utf8'),context);
  const call=(action,payload)=>{
    const signed=JSON.stringify({issuedAt:Date.now(),action,payload});
    const signature=crypto.createHmac('sha256',secret).update(signed).digest('base64url');
    return JSON.parse(context.doPost({postData:{contents:JSON.stringify({signed,signature})}}).text);
  };
  return {call,sheets};
}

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
  assert.equal(sheets.get('TinerEX Заявки').rows.length,2);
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
