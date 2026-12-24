import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
function receiver() {
  const sheets=new Map(),properties={D1_CUTOVER_FROZEN:'1',D1_SNAPSHOT_ID:'snapshot'};
  const book={getSheetByName:name=>sheets.get(name),insertSheet(name){
    const rows=[],sheet={rows,getMaxRows:()=>1000,getMaxColumns:()=>100,getLastColumn:()=>Math.max(0,...Array.from(rows,r=>r?.length||0)),setFrozenRows(){},getRange(start,column,height=1,width=1){return {
      getValue:()=>rows[start-1]?.[column-1]??'',setNumberFormat(){return this;},setValues(values){values.forEach((row,i)=>{rows[start-1+i]??=[];row.forEach((value,j)=>rows[start-1+i][column-1+j]=value);});return this;}
    };}};sheets.set(name,sheet);return sheet;
  }};
  const context={SpreadsheetApp:{getActiveSpreadsheet:()=>book,flush(){}},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},PropertiesService:{getScriptProperties:()=>({getProperty:name=>properties[name]})}};
  vm.createContext(context);vm.runInContext(fs.readFileSync('google-apps-script/D1Reports.gs','utf8'),context);
  return {sheets,properties,send:items=>context.d1Report_({snapshotId:'snapshot',items})};
}
test('Sheets reports reject stale delivery and keep original business tabs untouched',()=>{
  const f=receiver(),row={id:1,revision:3,collection:'TinerEX Пользователи',position:2,data:['123','@name',80]};
  f.send([row]);f.send([{...row,id:2,revision:2,data:['123','old',1]}]);f.send([row]);
  assert.equal(f.sheets.size,1);
  assert.deepEqual(f.sheets.get('D1 TinerEX Пользователи').rows[2],[3,'123',"'@name",80]);
  f.send([{...row,id:3,revision:4,data:null}]);
  assert.deepEqual(f.sheets.get('D1 TinerEX Пользователи').rows[2],[4,'','','']);
});
test('reports fail closed before the separately approved cutover',()=>{
  const f=receiver();f.properties.D1_CUTOVER_FROZEN='0';
  assert.throws(()=>f.send([]),/not enabled/);assert.equal(f.sheets.size,0);
});
