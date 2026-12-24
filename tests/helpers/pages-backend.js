import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

export function backend() {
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
    if(action==='case_open')payload={giftRoll:99,giftPick:0,...payload};
    const signed=JSON.stringify({issuedAt:Date.now(),action,payload});
    const signature=crypto.createHmac('sha256',secret).update(signed).digest('base64url');
    return JSON.parse(context.doPost({postData:{contents:JSON.stringify({signed,signature})}}).text);
  };
  return {call,sheets,pickGift:(...args)=>context.giftForOpening_(...args)};
}

