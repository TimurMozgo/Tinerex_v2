import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { File } from 'node:buffer';
import worker from '../cloudflare-worker/src/index.js';

const env={BOT_TOKEN:'123456:test-token',APPS_SCRIPT_URL:'https://script.google.com/macros/s/test-script/exec',APPS_SCRIPT_SECRET:'a-secret-longer-than-32-characters-for-tests',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(64),FRONTEND_ORIGIN:'https://timurmozgo.github.io',FRONTEND_URL:'https://timurmozgo.github.io/Tinerex_v2/',ADMIN_IDS:'6088315974,1246079025',BOT_USERNAME:'TinerEXBot'};
function initData(id=123456789) {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'Client',username:'client_name'})});
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${key}=${value}`).join('\n');
  const secret=crypto.createHmac('sha256','WebAppData').update(env.BOT_TOKEN).digest();
  params.set('hash',crypto.createHmac('sha256',secret).update(check).digest('hex'));
  return params.toString();
}
function request(path,{method='GET',body,init=initData()}={}) {
  return new Request(`https://tinerex-api.example.workers.dev${path}`,{method,headers:{Origin:env.FRONTEND_ORIGIN,'X-Telegram-Init-Data':init},body});
}
const answer=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});

test('Pages flow accepts a receipt and notifies client after admin rejection',async()=>{
  const originalFetch=globalThis.fetch,originalFile=globalThis.File;
  globalThis.File=File;
  const calls=[];
  const settingsValue={usdUahRate:60,card:'1234 5678 9012 3456',cashbackPercent:0};
  let order={id:'123456',public_code:'123456',user_id:'123456789',username:'client_name',first_name:'Client',asset:'STARS',network:'TELEGRAM',uah_amount:100,crypto_amount:92,recipient:'@friend_name',card_number:'1234 5678 9012 3456',status:'pending_payment',created_at:new Date().toISOString()};
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if(url.includes('script.google.com')) {
      const signed=JSON.parse(JSON.parse(options.body).signed);
      calls.push({type:'sheet',action:signed.action,payload:signed.payload});
      const data=signed.action==='settings'?settingsValue:signed.action==='admin_setting'?{value:settingsValue[signed.payload.key==='MY_BANK_CARD'?'card':'usdUahRate']=signed.payload.key==='MY_BANK_CARD'?signed.payload.value:Number(signed.payload.value)}:signed.action==='bootstrap'?{user:{tg_id:String(signed.payload.user.id),first_name:'Client',username:'client_name',florcoin_balance_tenths:0},invited:0,orders:[]}:signed.action==='create'?{order}:signed.action==='order'?{order}:signed.action==='paid'?{order:order={...order,status:'waiting_admin',receipt_file_id:'photo-id'}}:signed.action==='decision'?{order:order={...order,status:signed.payload.approved?'completed':'rejected',rejection_reason:signed.payload.reason || ''}}:null;
      return answer({ok:true,data});
    }
    if(url.includes('api.binance.com')) return answer({askPrice:'1'});
    if(url.includes('timurmozgo.github.io/Tinerex_v2/assets/bot-avatar.jpg')) return new Response(Buffer.alloc(2048,0xff),{status:200,headers:{'Content-Type':'image/jpeg'}});
    if(url.includes('api.telegram.org')) {
      const method=url.split('/').at(-1);
      const body=options.body instanceof FormData?Object.fromEntries(options.body.entries()):JSON.parse(options.body);
      calls.push({type:'bot',method,body});
      return answer({ok:true,result:method==='sendPhoto'?{message_id:10,photo:[{file_id:'photo-id'}]}:method==='getMe'?{username:'TinerEXBot'}:{message_id:11}});
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const setupDenied=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/setup',{method:'POST',body:'{}'}),env);
    assert.equal(setupDenied.status,403);
    const setupCheck=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/setup',{method:'POST',headers:{'X-Tinerex-Setup-Secret':env.TELEGRAM_WEBHOOK_SECRET},body:'{}'}),env);
    assert.equal((await setupCheck.json()).botUsername,'TinerEXBot');
    const setupProfile=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/setup',{method:'POST',headers:{'X-Tinerex-Setup-Secret':env.TELEGRAM_WEBHOOK_SECRET},body:'{"profile":true}'}),env);
    assert.equal((await setupProfile.json()).profileUpdated,true);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='setChatMenuButton'&&call.body.menu_button?.type==='web_app'));
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='setMyProfilePhoto'));
    const start=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message:{from:{id:123456789,first_name:'Client'},chat:{id:123456789},text:'/start'}})}),env);
    assert.equal(start.status,200);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&String(call.body.text).includes('Привет, Client!')&&call.body.reply_markup?.inline_keyboard?.[0]?.[0]?.web_app?.url===env.FRONTEND_URL));
    const denied=await worker.fetch(request('/api/stars/quote?uah=100',{init:'invalid'}),env);
    assert.equal(denied.status,401);
    const quoted=await worker.fetch(request('/api/stars/quote?uah=100'),env);
    assert.equal((await quoted.json()).stars,92);
    const adminBootstrap=await worker.fetch(request('/api/bootstrap',{init:initData(6088315974)}),env);
    assert.equal((await adminBootstrap.json()).isAdmin,true);
    const forbiddenCard=await worker.fetch(request('/api/admin/card',{method:'POST',body:JSON.stringify({card:'1111222233334444'})}),env);
    assert.equal(forbiddenCard.status,403);
    const adminCard=await worker.fetch(request('/api/admin/card',{method:'POST',init:initData(1246079025),body:JSON.stringify({card:'1111 2222 3333 4444'})}),env);
    assert.equal((await adminCard.json()).card,'1111222233334444');
    assert.equal(settingsValue.card,'1111222233334444');
    const adminSettings=await worker.fetch(request('/api/admin/settings',{init:initData(6088315974)}),env);
    assert.equal((await adminSettings.json()).card,'1111222233334444');
    const created=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,expectedCryptoAmount:92})}),env);
    assert.equal((await created.json()).order.public_code,'123456');
    const form=new FormData();form.append('receipt',new File([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0,0,0,0,0])],'receipt.png',{type:'image/png'}));
    const paid=await worker.fetch(request('/api/orders/123456/receipt',{method:'POST',body:form}),env);
    assert.equal((await paid.json()).order.status,'waiting_admin');
    assert.deepEqual(calls.filter(call=>call.type==='bot'&&call.method==='sendPhoto').map(call=>String(call.body.chat_id)).sort(),['1246079025','6088315974']);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&String(call.body.text).includes('в течение 5 минут')));
    const rejection=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({callback_query:{id:'callback',from:{id:6088315974},data:'no:123456',message:{chat:{id:6088315974},message_id:10,photo:[{}]}}})}),env);
    assert.equal(rejection.status,200);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&call.body.reply_markup?.force_reply));
    await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message:{from:{id:6088315974},chat:{id:6088315974},text:'Оплата не поступила',reply_to_message:{text:'Причина отказа по заявке #123456 — ответьте на это сообщение.'}}})}),env);
    assert.equal(order.status,'rejected');
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&call.body.chat_id==='123456789'&&String(call.body.text).includes('Оплата не поступила')));
  } finally {globalThis.fetch=originalFetch;globalThis.File=originalFile;}
});
