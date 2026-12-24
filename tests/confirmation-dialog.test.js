import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture() {
  const nodes = Object.fromEntries(['accept','cancel','message'].map(key => [key, Object.assign(new EventTarget(), {focus(){},textContent:''})]));
  let focused = 0;
  const dialog = Object.assign(new EventTarget(), {
    open:false,
    querySelector(selector){return nodes[selector.match(/confirm-(\w+)/)[1]];},
    showModal(){this.open=true;},
    close(){this.open=false;},
  });
  const context = {window:{},document:{activeElement:{isConnected:true,focus(){focused++;}}}};
  vm.runInNewContext(readFileSync(new URL('../public/confirmation-dialog.js',import.meta.url),'utf8'),context);
  return {dialog,nodes,ask:context.window.createConfirmationDialog(dialog),focused:()=>focused};
}

test('confirmation requires accept and restores focus', async () => {
  const f=fixture(); const answer=f.ask('Подтвердите отправку');
  assert.equal(f.dialog.open,true); assert.equal(f.nodes.message.textContent,'Подтвердите отправку');
  f.nodes.accept.dispatchEvent(new Event('click'));
  assert.equal(await answer,true); assert.equal(f.dialog.open,false); assert.equal(f.focused(),1);
});
for (const action of ['cancel','escape','close']) test(`confirmation dismisses safely: ${action}`,async()=>{
  const f=fixture(); const answer=f.ask('Действие');
  if(action==='cancel') f.nodes.cancel.dispatchEvent(new Event('click'));
  if(action==='escape') f.dialog.dispatchEvent(new Event('cancel',{cancelable:true}));
  if(action==='close') {f.dialog.close();f.dialog.dispatchEvent(new Event('close'));}
  assert.equal(await answer,false); assert.equal(f.dialog.open,false);
});
test('a second request cannot replace a pending confirmation',async()=>{
  const f=fixture(); const first=f.ask('Первая');
  assert.equal(await f.ask('Вторая'),false); assert.equal(f.nodes.message.textContent,'Первая');
  f.nodes.cancel.dispatchEvent(new Event('click')); assert.equal(await first,false);
});
test('a queued close event cannot cancel the next open confirmation',async()=>{
  const f=fixture(); const first=f.ask('Первая');
  f.nodes.accept.dispatchEvent(new Event('click')); assert.equal(await first,true);
  const second=f.ask('Вторая'); f.dialog.dispatchEvent(new Event('close'));
  f.nodes.accept.dispatchEvent(new Event('click')); assert.equal(await second,true);
});
