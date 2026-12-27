import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function fixture() {
  const inputs=[],selected=[],errors=[];
  const document={body:{append(){}},createElement(){
    const listeners={};
    const input={style:{},files:[],setAttribute(){},addEventListener(name,fn){listeners[name]=fn;},
      click(){this.clicked=true;},remove(){this.removed=true;},emit(name){listeners[name]?.();}};
    inputs.push(input);return input;
  }};
  const window={};vm.runInNewContext(fs.readFileSync('public/receipt-picker.js','utf8'),{window,document});
  const picker=window.createReceiptPicker({onSelect:f=>selected.push(f),onError:e=>errors.push(e)});
  return {picker,inputs,selected,errors};
}
const photo={name:'receipt.jpg',size:1024,type:'image/jpeg'};

test('interrupted native picker can reopen without a cancel/change event',()=>{
  const f=fixture();f.picker.open();const abandoned=f.inputs[0];
  f.picker.open();const retry=f.inputs[1];
  assert.ok(abandoned.removed);assert.ok(retry.clicked);
  abandoned.files=[photo];abandoned.emit('change');assert.equal(f.picker.file,null);
  retry.files=[photo];retry.emit('change');assert.equal(f.picker.file,photo);
  assert.equal(f.selected.length,1);
});
test('cancelled or invalid replacement preserves the selected receipt',()=>{
  const f=fixture();f.picker.open();f.inputs[0].files=[photo];f.inputs[0].emit('change');
  f.picker.open();f.inputs[1].emit('cancel');assert.equal(f.picker.file,photo);
  f.picker.open();f.inputs[2].emit('change');assert.equal(f.picker.file,photo);
  f.picker.open();assert.equal(f.inputs[3].accept,'image/*');
  f.inputs[3].files=[{name:'report.pdf',size:1024,type:'application/pdf'}];f.inputs[3].emit('change');
  assert.equal(f.picker.file,photo);assert.equal(f.errors.length,1);
  f.picker.open();f.inputs[4].files=[{...photo,size:6*1024*1024}];f.inputs[4].emit('change');
  assert.equal(f.errors.length,2);assert.equal(f.picker.file,photo);
});
test('changing orders invalidates late picker results and permits selecting the same photo again',()=>{
  const f=fixture();f.picker.open();const old=f.inputs[0];f.picker.clear();
  old.files=[photo];old.emit('change');assert.equal(f.picker.file,null);
  for(let i=0;i<2;i++){f.picker.open();const input=f.inputs.at(-1);input.files=[photo];input.emit('change');}
  assert.equal(f.selected.length,2);
  f.picker.clear();assert.equal(f.picker.file,null);
});
