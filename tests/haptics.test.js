import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
test('haptics selects Telegram signals, debounces taps and tolerates unsupported clients',()=>{
  const calls=[],listeners={},window={Telegram:{WebApp:{isVersionAtLeast:()=>true,HapticFeedback:{impactOccurred:v=>calls.push(['tap',v]),selectionChanged:()=>calls.push(['selection']),notificationOccurred:v=>calls.push(['notification',v])}}}};
  const context={window,navigator:{},performance:{now:()=>100},document:{addEventListener:(name,handler)=>listeners[name]=handler}};
  vm.runInNewContext(fs.readFileSync('public/haptics.js','utf8'),context);
  window.tinerHaptic();window.tinerHaptic();window.tinerHaptic('selection');window.tinerHaptic('success');window.tinerHaptic('error');
  assert.deepEqual(calls,[['tap','light'],['selection'],['notification','success'],['notification','error']]);
  window.Telegram.WebApp.HapticFeedback.notificationOccurred=()=>{throw new Error('unsupported');};
  assert.doesNotThrow(()=>window.tinerHaptic('success'));
  delete window.Telegram;assert.doesNotThrow(()=>window.tinerHaptic('error'));
});
