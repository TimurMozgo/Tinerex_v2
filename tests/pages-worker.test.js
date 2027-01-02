import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { File } from 'node:buffer';
import worker from '../cloudflare-worker/src/index.js';
import {RELEASE} from '../cloudflare-worker/src/release.js';

const env={RUNTIME_STATE:{get:async()=>({enabled:false})},BOT_TOKEN:'123456:test-token',APPS_SCRIPT_URL:'https://script.google.com/macros/s/test-script/exec',APPS_SCRIPT_SECRET:'a-secret-longer-than-32-characters-for-tests',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(64),FRONTEND_ORIGIN:'https://timurmozgo.github.io',FRONTEND_URL:'https://timurmozgo.github.io/Tinerex_v2/',ADMIN_IDS:'6088315974,1246079025',BOT_USERNAME:'TinerEXBot'};
function initData(id=123456789,firstName='Client') {
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:firstName,username:'client_name'})});
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${key}=${value}`).join('\n');
  const secret=crypto.createHmac('sha256','WebAppData').update(env.BOT_TOKEN).digest();
  params.set('hash',crypto.createHmac('sha256',secret).update(check).digest('hex'));
  return params.toString();
}
function request(path,{method='GET',body,init=initData()}={}) {
  return new Request(`https://tinerex-api.example.workers.dev${path}`,{method,headers:{Origin:env.FRONTEND_ORIGIN,'X-Telegram-Init-Data':init},body});
}
const answer=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});

test('session opens without Google Sheets or exchange APIs',async()=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{ throw new Error('Startup must not request an external service'); };
  try {
    const response=await worker.fetch(request('/api/session',{init:initData(123456789,'Тимур ✨')}),{...env,BOX_ENABLED:'1'});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.user.first_name,'Тимур ✨');
    assert.equal(data.sessionDeferred,true);
    assert.equal(data.ratesDeferred,true);
    assert.equal(data.caseDeferred,true);
  } finally {globalThis.fetch=originalFetch;}
});

test('gift opening never notifies admins; inventory actions use only the authenticated owner and stored price',async()=>{
  const originalFetch=globalThis.fetch,calls=[];let action='';
  globalThis.fetch=async(input,options={})=>{
    if(String(input).includes('script.google.com')) {
      const signed=JSON.parse(JSON.parse(options.body).signed);calls.push(signed);action=signed.action;
      if(action==='notify_claim')return answer({ok:true,data:{items:[]}});
      return answer({ok:true,data:{opening:{id:'123456',gift_id:'cup',status:action==='inventory_withdraw'?'gift_pending':'gift_inventory'},status:{inventory:[]}}});
    }
    throw new Error('No direct Telegram request is expected');
  };
  try {
    const opened=await worker.fetch(request('/api/cases/open',{method:'POST',body:JSON.stringify({boxId:'daily',requestId:crypto.randomUUID()})}),{...env,BOX_ENABLED:'1'});
    assert.equal(opened.status,200);assert.deepEqual(calls.map(item=>item.action),['case_open']);
    calls.length=0;
    const sale=await worker.fetch(request('/api/inventory/123456/sell',{method:'POST',body:JSON.stringify({actorId:'someone_else',amount:999999})}),env);
    assert.equal(sale.status,200);assert.equal(calls[0].action,'inventory_sell');
    assert.deepEqual(calls[0].payload,{actorId:123456789,code:'123456'});
    calls.length=0;
    const denied=await worker.fetch(request('/api/inventory/123456/sell',{method:'POST',init:''}),env);
    assert.notEqual(denied.status,200);assert.equal(calls.length,0);
    const withdrawn=await worker.fetch(request('/api/inventory/123456/withdraw',{method:'POST'}),env);
    assert.equal(withdrawn.status,200);assert.deepEqual(calls.map(item=>item.action),['inventory_withdraw','stars_auto_info']);
    assert.deepEqual(calls[1].payload,{code:'123456',actorId:'123456789'});
  } finally {globalThis.fetch=originalFetch;}
});

test('referral share prepares a branded card for the signed-in user',async()=>{
  const originalFetch=globalThis.fetch;
  let prepared;
  globalThis.fetch=async (input,options={})=>{
    assert.match(String(input),/api\.telegram\.org\/bot/);
    prepared=JSON.parse(options.body);
    return answer({ok:true,result:{id:'prepared-referral',expiration_date:Math.floor(Date.now()/1000)+3600}});
  };
  try {
    const denied=await worker.fetch(request('/api/referral/share',{method:'POST',init:''}),env);
    assert.notEqual(denied.status,200);
    assert.equal(prepared,undefined);
    const response=await worker.fetch(request('/api/referral/share',{method:'POST'}),env);
    assert.equal(response.status,200);
    assert.equal((await response.json()).id,'prepared-referral');
    assert.equal(prepared.user_id,123456789);
    assert.match(prepared.result.photo_url,/\/Tinerex_v2\/assets\/referral-banner\.jpg\?v=20270102-gold$/);
    assert.equal(prepared.result.reply_markup.inline_keyboard[0][0].url,'https://t.me/TinerEXBot?startapp=ref_123456789');
    assert.equal(prepared.allow_user_chats,true);
  } finally {globalThis.fetch=originalFetch;}
});

test('invited avatars use short-lived signed URLs and keep the bot token server-side',async()=>{
  const originalFetch=globalThis.fetch;
  const calls=[];
  let telegramFailure=false,publicPhotoAvailable=false;
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if (url.includes('script.google.com')) return answer({ok:true,data:{user:{tg_id:'123456789',first_name:'Client',username:'client_name'},invited:1,referrals:[{tg_id:'987654321',first_name:'Friend',username:'friend_name'}],orders:[]}});
    if (url.startsWith('https://t.me/i/userpic/320/')) {calls.push('public');return publicPhotoAvailable?new Response(Uint8Array.from([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}}):new Response(null,{status:404});}
    if (url.includes('/getUserProfilePhotos')) {calls.push('photos');return telegramFailure?answer({ok:false,description:'user not found'}):answer({ok:true,result:{photos:[[{file_id:'small-avatar'}]]}});}
    if (url.includes('/getFile')) {calls.push('file');assert.equal(JSON.parse(options.body).file_id,'small-avatar');return answer({ok:true,result:{file_path:'photos/avatar.jpg'}});}
    if (url.includes('/file/bot')) {calls.push('image');return new Response(Uint8Array.from([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}});}
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const bootstrap=await worker.fetch(request('/api/bootstrap'),env);
    assert.equal(bootstrap.status,200);
    const avatarUrl=(await bootstrap.json()).referrals[0].avatar_url;
    assert.ok(avatarUrl.startsWith('https://tinerex-api.example.workers.dev/api/referral/avatar/987654321?'));
    assert.ok(!avatarUrl.includes(env.BOT_TOKEN));
    const tampered=new URL(avatarUrl);tampered.pathname='/api/referral/avatar/111111111';
    assert.equal((await worker.fetch(new Request(tampered),env)).status,403);
    const tamperedName=new URL(avatarUrl);tamperedName.searchParams.set('username','anotheruser');
    assert.equal((await worker.fetch(new Request(tamperedName),env)).status,403);
    assert.deepEqual(calls,[]);
    const image=await worker.fetch(new Request(avatarUrl),env);
    assert.equal(image.status,200);
    assert.equal(image.headers.get('Content-Type'),'image/jpeg');
    assert.deepEqual([...new Uint8Array(await image.arrayBuffer())],[255,216,255,217]);
    assert.deepEqual(calls,['public','photos','file','image']);
    publicPhotoAvailable=true;
    assert.equal((await worker.fetch(new Request(avatarUrl),env)).status,200);
    assert.deepEqual(calls,['public','photos','file','image','public']);
    publicPhotoAvailable=false;
    telegramFailure=true;
    assert.equal((await worker.fetch(new Request(avatarUrl),env)).status,502);
  } finally {globalThis.fetch=originalFetch;}
});

test('case prize endpoint exposes only current pools to authenticated users',async()=>{
  const originalFetch=globalThis.fetch;
  const pools={daily:[{asset:'NIKO',amount:5,weight:45},{asset:'DOGS',amount:1,weight:40},{asset:'GRAM',amount:0.001,weight:15}]};
  globalThis.fetch=async (input,options={})=>{
    assert.match(String(input),/script\.google\.com/);
    const signed=JSON.parse(JSON.parse(options.body).signed);
    assert.equal(signed.action,'case_admin');
    assert.equal(signed.payload.adminId,6088315974);
    return answer({ok:true,data:{pools,withdrawals:[{payout_address:'private'}],costs:{spark:500}}});
  };
  try {
    const unauthenticated=await worker.fetch(request('/api/cases/prizes',{init:''}),{...env,BOX_ENABLED:'1'});
    assert.notEqual(unauthenticated.status,200);
    const response=await worker.fetch(request('/api/cases/prizes'),{...env,BOX_ENABLED:'1'});
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{pools:{daily:[{asset:'NIKO'},{asset:'DOGS'},{asset:'GRAM'}]},release:RELEASE});
  } finally {globalThis.fetch=originalFetch;}
});

test('only USDT and GRAM can be bought, with live GRAM spot price',async()=>{
  const originalFetch=globalThis.fetch;
  const created=[];
  const settings={usdUahRate:60,card:'1234567890123456',cashbackPercent:0,assetPrices:{DOGS:0.000025,GRAM:0.9,TRUMP:1,DASH:32}};
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if (url.includes('script.google.com')) {
      const signed=JSON.parse(JSON.parse(options.body).signed);
      if (signed.action==='admin_setting') {
        const asset=signed.payload.key.replace('ASSET_USD_','');
        settings.assetPrices[asset]=Number(signed.payload.value);
        return answer({ok:true,data:{value:signed.payload.value}});
      }
      if (signed.action==='create') {created.push(signed.payload);return answer({ok:true,data:{order:{id:'654321',public_code:'654321',...signed.payload}}});}
      return answer({ok:true,data:settings});
    }
    if (url.includes('api.bybit.com')) {
      const symbol=new URL(url).searchParams.get('symbol');
      const quotes={GRAMUSDT:0.73};
      return answer({retCode:0,result:{category:'spot',list:quotes[symbol]?[{symbol,ask1Price:String(quotes[symbol])}]:[]}});
    }
    if (url.includes('api.gateio.ws')) return answer([{currency_pair:'DASH_USDT',lowest_ask:'28'}]);
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const rates=await (await worker.fetch(request('/api/rates'),env)).json();
    assert.equal(rates.prices.GRAM.source,'Bybit');
    for(const asset of ['DOGS','TRUMP','DASH']) assert.equal(rates.prices[asset],undefined);
    assert.equal(rates.prices.GRAM.usd_price,0.73);
    const health=await (await worker.fetch(new Request('https://tinerex-api.example.workers.dev/market/health'),env)).json();
    assert.equal(health.prices.GRAM.usd_price,0.73);
    for (const asset of ['USDT','GRAM']) {
      const response=await worker.fetch(request(`/api/crypto/quote?asset=${asset}&uah=100`),env);
      assert.equal(response.status,200,asset);
      assert.ok((await response.json()).cryptoAmount>0,asset);
    }
    for (const asset of ['DOGS','TRUMP','DASH']) assert.equal((await worker.fetch(request(`/api/crypto/quote?asset=${asset}&uah=100`),env)).status,400);
    const reverse=await (await worker.fetch(request('/api/crypto/quote?asset=GRAM&crypto=5'),env)).json();
    assert.deepEqual(reverse,{asset:'GRAM',uahAmount:219,cryptoAmount:5,release:RELEASE});
    const orderInput={requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'GRAM',network:'TON',recipient:'UQwallet',uahAmount:219,expectedCryptoAmount:5,quoteMode:'coin',desiredCryptoAmount:'5'};
    const mismatched=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({...orderInput,uahAmount:218})}),env);
    assert.equal(mismatched.status,400);
    assert.match((await mismatched.json()).error,/Курс изменился/);
    const ordered=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify(orderInput)}),env);
    assert.equal(ordered.status,200);
    assert.equal(created[0].cryptoAmount,5);
    assert.equal(created[0].uahAmount,219);
    const denied=await worker.fetch(request('/api/admin/asset-price',{method:'POST',body:JSON.stringify({asset:'GRAM',usdPrice:'1.1'})}),env);
    assert.equal(denied.status,403);
    const saved=await worker.fetch(request('/api/admin/asset-price',{method:'POST',init:initData(6088315974),body:JSON.stringify({asset:'GRAM',usdPrice:'1,1'})}),env);
    assert.equal((await saved.json()).usdPrice,1.1);
    const updated=await (await worker.fetch(request('/api/rates'),env)).json();
    assert.equal(updated.prices.GRAM.usd_price,0.73);
  } finally {globalThis.fetch=originalFetch;}
});

test('market outage uses the admin reserve price',async()=>{
  const {default: isolatedWorker}=await import('../cloudflare-worker/src/index.js?market-fallback=1');
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async (input)=>{
    if (String(input).includes('script.google.com')) return answer({ok:true,data:{usdUahRate:60,card:'',cashbackPercent:0,assetPrices:{DOGS:0.000025,GRAM:0.9,TRUMP:1,DASH:32}}});
    throw new Error('market unavailable');
  };
  try {
    const response=await isolatedWorker.fetch(request('/api/rates'),env);
    const rates=await response.json();
    assert.equal(rates.prices.GRAM.source,'admin');
    assert.equal(rates.prices.GRAM.usd_price,0.9);
  } finally {globalThis.fetch=originalFetch;}
});

test('Pages flow accepts a receipt and notifies client after admin rejection',async()=>{
  const originalFetch=globalThis.fetch,originalFile=globalThis.File;
  globalThis.File=File;
  const calls=[];let queued=[];
  const settingsValue={usdUahRate:60,card:'1234 5678 9012 3456',cashbackPercent:0,assetPrices:{DOGS:0.000025,GRAM:0.9,TRUMP:1,DASH:32}};
  let order={id:'123456',public_code:'123456',user_id:'123456789',username:'client_name',first_name:'Client',asset:'STARS',network:'TELEGRAM',uah_amount:99,crypto_amount:107,recipient:'@friend_name',card_number:'1234 5678 9012 3456',status:'pending_payment',created_at:new Date().toISOString()};
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if(url==='https://fragment.com/stars/buy') return new Response('<input name="stars" value="50"><div class="icon-usd">0.75</div><div class="icon-ton">1.5</div></label> api?hash=testhash',{headers:{'Set-Cookie':'stel_ssid=test; Path=/; Secure'}});
    if(url.startsWith('https://fragment.com/api?')) {
      const quantity=Number(new URLSearchParams(options.body).get('quantity'));
      return answer({cur_price:`<div class="icon-usd">${(quantity*0.015).toFixed(2)}</div><div class="icon-ton">${quantity*0.03}</div>`});
    }
    if(url.includes('script.google.com')) {
      const signed=JSON.parse(JSON.parse(options.body).signed);
      calls.push({type:'sheet',action:signed.action,payload:signed.payload});
      if(signed.action==='operator_check')return answer({ok:true,data:{owner:String(signed.payload.adminId)}});
      if(signed.action==='notify_settle')return answer({ok:true,data:{ok:true}});
      if(signed.action==='notify_claim'){const items=queued;queued=[];return answer({ok:true,data:{items}});}
      if(signed.action==='paid' || signed.action==='decision') {
        const waiting=signed.action==='paid';
        const text=waiting?'Ваша заявка на рассмотрении в течение 5 минут':signed.payload.approved?'Заявка #'+order.public_code+' одобрена':'Оплата не поступила';
        queued.push(...['123456789','6088315974','1246079025'].map(id=>({id:id+order.public_code,lease:'lease',method:waiting && id!=='123456789'?'sendPhoto':'sendMessage',body:{chat_id:id,text,photo:'photo-id',caption:text}})));
        if(!waiting)assert.equal(signed.payload.enforceOwner,true);
      }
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
    assert.equal((await quoted.json()).stars,107);
    const reverseQuote=await worker.fetch(request('/api/stars/quote?stars=50'),env);
    assert.deepEqual(await reverseQuote.json(),{uahAmount:48,stars:50,available:true,release:RELEASE});
    const invalidStars=await worker.fetch(request('/api/stars/quote?stars=49'),env);
    assert.equal(invalidStars.status,400);
    const belowMinimum=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({requestId:'cccccccc-cccc-4ccc-cccc-cccccccccccc',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',quoteMode:'stars',desiredStars:49,uahAmount:47,expectedCryptoAmount:49})}),env);
    assert.equal(belowMinimum.status,400);
    assert.equal(calls.some(call=>call.type==='sheet'&&call.action==='create'&&call.payload.requestId==='cccccccc-cccc-4ccc-cccc-cccccccccccc'),false);
    const adminBootstrap=await worker.fetch(request('/api/bootstrap',{init:initData(6088315974)}),env);
    assert.equal((await adminBootstrap.json()).isAdmin,true);
    const forbiddenCard=await worker.fetch(request('/api/admin/card',{method:'POST',body:JSON.stringify({card:'1111222233334444'})}),env);
    assert.equal(forbiddenCard.status,403);
    const adminCard=await worker.fetch(request('/api/admin/card',{method:'POST',init:initData(1246079025),body:JSON.stringify({card:'1111 2222 3333 4444'})}),env);
    assert.equal((await adminCard.json()).card,'1111222233334444');
    assert.equal(settingsValue.card,'1111222233334444');
    const adminSettings=await worker.fetch(request('/api/admin/settings',{init:initData(6088315974)}),env);
    assert.equal((await adminSettings.json()).card,'1111222233334444');
    const oldPrice=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:100,expectedCryptoAmount:92})}),env);
    assert.equal(oldPrice.status,400);
    const created=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',uahAmount:99,expectedCryptoAmount:107})}),env);
    assert.equal((await created.json()).order.public_code,'123456');
    const reverseOrder=await worker.fetch(request('/api/orders',{method:'POST',body:JSON.stringify({requestId:'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',asset:'STARS',network:'TELEGRAM',recipient:'@friend_name',quoteMode:'stars',desiredStars:50,uahAmount:48,expectedCryptoAmount:50})}),env);
    assert.equal(reverseOrder.status,200);
    assert.equal(calls.find(call=>call.type==='sheet'&&call.action==='create'&&call.payload.requestId==='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb').payload.cryptoAmount,50);
    const missingReceipt=await worker.fetch(request('/api/orders/123456/receipt',{method:'POST',body:new FormData()}),env);
    assert.equal(missingReceipt.status,400);
    const invalidReceipt=new FormData();invalidReceipt.append('receipt',new File(['not an image'],'receipt.png',{type:'image/png'}));
    assert.equal((await worker.fetch(request('/api/orders/123456/receipt',{method:'POST',body:invalidReceipt}),env)).status,400);
    assert.equal(order.status,'pending_payment');
    assert.equal(calls.filter(call=>call.type==='sheet'&&call.action==='paid').length,0);
    assert.equal(calls.filter(call=>call.type==='bot'&&call.method==='sendPhoto').length,0);
    const form=new FormData();form.append('receipt',new File([Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0,0,0,0,0])],'receipt.png',{type:'image/png'}));
    const paid=await worker.fetch(request('/api/orders/123456/receipt',{method:'POST',body:form}),env);
    assert.equal((await paid.json()).order.status,'waiting_admin');
    const retried=await worker.fetch(request('/api/orders/123456/receipt',{method:'POST',body:new FormData()}),env);
    assert.equal((await retried.json()).order.status,'waiting_admin');
    assert.equal(calls.filter(call=>call.type==='sheet'&&call.action==='paid').length,1);
    assert.deepEqual(calls.filter(call=>call.type==='bot'&&call.method==='sendPhoto').map(call=>String(call.body.chat_id)).sort(),['1246079025','6088315974','6088315974']);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&String(call.body.text).includes('в течение 5 минут')));
    const rejection=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({callback_query:{id:'callback',from:{id:6088315974},data:'no:123456',message:{chat:{id:6088315974},message_id:10,photo:[{}]}}})}),env);
    assert.equal(rejection.status,200);
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&call.body.reply_markup?.force_reply));
    await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message:{from:{id:6088315974},chat:{id:6088315974},text:'Оплата не поступила',reply_to_message:{text:'Причина отказа по заявке #123456 — ответьте на это сообщение.'}}})}),env);
    assert.equal(order.status,'rejected');
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&call.body.chat_id==='123456789'&&String(call.body.text).includes('Оплата не поступила')));
    order={...order,public_code:'654321',id:'654321',status:'waiting_admin',rejection_reason:''};
    const approval=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({callback_query:{id:'approve',from:{id:1246079025},data:'ok:654321',message:{chat:{id:1246079025},message_id:20,photo:[{}]}}})}),env);
    assert.equal(approval.status,200);
    assert.equal(order.status,'completed');
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&call.body.chat_id==='123456789'&&String(call.body.text).includes('#654321 одобрена')));
    assert.ok(calls.some(call=>call.type==='bot'&&call.method==='sendMessage'&&String(call.body.chat_id)==='6088315974'&&String(call.body.text).includes('#654321')));
  } finally {globalThis.fetch=originalFetch;globalThis.File=originalFile;}
});

test('production box API opens cases and routes withdrawals to both admins',async()=>{
  const originalFetch=globalThis.fetch;
  const calls=[];
  const boxEnv={...env,BOX_ENABLED:'1'};
  const caseState={server_now:Date.now(),next_free_at:0,bonus_opens:1,florcoin_balance_tenths:2000,case_costs_tenths:{spark:500,pulse:1000,legend:2500},prize_balances:{NIKO:5,DOGS:0,GRAM:0},case_minimums:{NIKO:'5',DOGS:'100',GRAM:'2'},withdrawals:[],history:[]};
  const withdrawal={id:'654321',user_id:'123456789',asset:'NIKO',amount:'5',payout_address:'UQ'+'a'.repeat(46),status:'waiting_admin'};
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if (url.includes('script.google.com')) {
      const signed=JSON.parse(JSON.parse(options.body).signed);calls.push({type:'sheet',...signed});
      const result={settings:{usdUahRate:60,card:'1234567890123456',cashbackPercent:2},bootstrap:{user:{tg_id:'123456789',florcoin_balance_tenths:2000,bonus_opens:1},invited:0,orders:[],rewardPending:[]},case_status:caseState,case_open:{opening:{id:'123456',box_id:'spark',prize_asset:'NIKO',prize_amount:'5'},status:{...caseState,florcoin_balance_tenths:1500}},case_withdraw:{withdrawal,status:{...caseState,prize_balances:{...caseState.prize_balances,NIKO:0}}},case_admin:{costs:caseState.case_costs_tenths,minimums:caseState.case_minimums,pools:{},withdrawals:[withdrawal]},case_finish_withdrawal:{withdrawal:{...withdrawal,status:'delivered'}}}[signed.action];
      return answer({ok:true,data:result});
    }
    if (url.includes('api.binance.com')) return answer({askPrice:'1'});
    if (url.includes('api.telegram.org')) {const method=url.split('/').at(-1),body=JSON.parse(options.body);calls.push({type:'bot',method,body});return answer({ok:true,result:{message_id:10}});}
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const bootstrap=await worker.fetch(request('/api/bootstrap'),boxEnv);
    const initial=await bootstrap.json();
    assert.equal(initial.boxEnabled,true);
    assert.equal(initial.caseDeferred,true);
    assert.equal(initial.ratesDeferred,true);
    assert.equal(calls.some(call=>call.type==='sheet'&&call.action==='case_status'),false);
    assert.equal(calls.some(call=>call.type==='sheet'&&call.action==='settings'),false);
    const denied=await worker.fetch(request('/api/admin/box'),boxEnv);
    assert.equal(denied.status,403);
    const opening=await worker.fetch(request('/api/cases/open',{method:'POST',body:JSON.stringify({boxId:'spark',requestId:'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'})}),boxEnv);
    assert.equal((await opening.json()).opening.prize_asset,'NIKO');
    assert.ok(calls.some(call=>call.type==='sheet'&&call.action==='case_open'&&call.payload.roll>=0&&call.payload.roll<100));
    const withdrawalResponse=await worker.fetch(request('/api/cases/withdraw',{method:'POST',body:JSON.stringify({asset:'NIKO',address:withdrawal.payout_address})}),boxEnv);
    assert.equal((await withdrawalResponse.json()).withdrawal.id,'654321');
    assert.deepEqual(calls.filter(call=>call.type==='bot'&&call.method==='sendMessage'&&String(call.body.text).includes('Вывод бонусов #654321')).map(call=>String(call.body.chat_id)).sort(),['1246079025','6088315974']);
    const admin=await worker.fetch(request('/api/admin/box',{init:initData(6088315974)}),boxEnv);
    assert.equal((await admin.json()).withdrawals.length,1);
    const finished=await worker.fetch(request('/api/admin/case-withdrawals/654321/delivered',{method:'POST',init:initData(1246079025)}),boxEnv);
    assert.equal((await finished.json()).withdrawal.status,'delivered');
    assert.ok(calls.some(call=>call.type==='bot'&&String(call.body.chat_id)==='123456789'&&String(call.body.text).includes('#654321')));
  } finally {globalThis.fetch=originalFetch;}
});

test('Google Sheets signature works for Cyrillic and emoji profile names',async()=>{
  const originalFetch=globalThis.fetch;
  const firstName='Тимур ✨';
  globalThis.fetch=async (input,options={})=>{
    const url=String(input);
    if (url.includes('script.google.com')) {
      const {signed,signature}=JSON.parse(options.body);
      assert.equal(/[^\x00-\x7f]/.test(signed),false);
      assert.equal(signature,crypto.createHmac('sha256',env.APPS_SCRIPT_SECRET).update(signed).digest('base64url'));
      const data=JSON.parse(signed);
      if (data.action==='settings') return answer({ok:true,data:{usdUahRate:60,card:'1234567890123456',cashbackPercent:2}});
      assert.equal(data.payload.user.first_name,firstName);
      return answer({ok:true,data:{user:{tg_id:'123456789',first_name:firstName,username:'client_name'},invited:0,orders:[]}});
    }
    if (url.includes('api.bybit.com')) {
      const symbol=new URL(url).searchParams.get('symbol');
      return answer({retCode:0,result:{category:'spot',list:[{symbol,ask1Price:'1'}]}});
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  try {
    const response=await worker.fetch(request('/api/bootstrap',{init:initData(123456789,firstName)}),{...env,BOX_ENABLED:'1'});
    assert.equal(response.status,200);
    assert.equal((await response.json()).user.first_name,firstName);
  } finally {globalThis.fetch=originalFetch;}
});

test('broadcast admin API sends the test only to the requesting admin and rejects clients',async()=>{
  const originalFetch=globalThis.fetch,calls=[];
  globalThis.fetch=async(url,options)=>{
    if(String(url).includes('api.telegram.org')){
      calls.push(JSON.parse(options.body));
      return answer({ok:true,result:{message_id:10}});
    }
    const {signed}=JSON.parse(options.body),input=JSON.parse(signed);
    assert.equal(input.action,'broadcast_test');
    return answer({ok:true,data:{id:input.payload.id,status:'tested'}});
  };
  try{
    const body=()=>{const f=new FormData();f.set('text','Проверка рассылки');return f};
    assert.equal((await worker.fetch(request('/api/admin/broadcast/test',{method:'POST',body:body()}),env)).status,403);
    assert.equal(calls.length,0);
    const response=await worker.fetch(request('/api/admin/broadcast/test',{method:'POST',body:body(),init:initData(6088315974)}),env);
    assert.equal(response.status,200);
    assert.equal(calls.length,1);assert.equal(calls[0].chat_id,6088315974);
    assert.equal(calls[0].reply_markup.inline_keyboard[0][0].web_app.url,env.FRONTEND_URL);
  }finally{globalThis.fetch=originalFetch;}
});

test('broadcast queue handles success, blocking, rate limits and unknown delivery separately',async()=>{
  const {runBroadcast}=await import('../cloudflare-worker/src/broadcast.js');
  const originalFetch=globalThis.fetch,settled=[];
  let index=0;
  globalThis.fetch=async()=>{
    index++;
    if(index===4) throw new Error('network failure');
    return answer(index===1?{ok:true}:index===2?{ok:false,error_code:403,description:'blocked'}:{ok:false,error_code:429,parameters:{retry_after:120}});
  };
  const sheet=async(env,action,p)=>{
    if(action==='broadcast_batch')return {text:'Hi',photoId:'image',items:[1,2,3,4].map(row=>({row,token:String(row),userId:String(row)}))};
    settled.push(p.items[0]);
  };
  try{
    await runBroadcast(env,sheet);
    assert.deepEqual(settled.map(i=>i.status),['sent','failed','pending','uncertain']);
    assert.ok(settled[2].retryAt>Date.now()+110000);
  }finally{globalThis.fetch=originalFetch;}
});

test('bot broadcast is private to owner and stores a tested copy with formatting intact',async()=>{
  const {broadcastWebhook}=await import('../cloudflare-worker/src/broadcast.js');
  const calls=[],records=[];
  const bot=async(env,method,body)=>{calls.push({method,body});return {message_id:99,entities:body.entities,caption_entities:body.caption_entities}};
  const sheet=async(env,action,p)=>{records.push({action,p});return {status:'running',total:2}};
  const message={message_id:10,from:{id:6088315974},chat:{id:6088315974,type:'private'},text:'/broadcast'};
  assert.equal(await broadcastWebhook({message},{...env},{sheet,bot}),true);
  assert.ok(calls.some(c=>c.method==='sendMessage' && c.body.reply_markup.force_reply));
  calls.length=0;
  assert.equal(await broadcastWebhook({message:{...message,from:{id:1246079025},chat:{id:1246079025}}},env,{sheet,bot}),false);
  assert.equal(calls.length,0);
  message.text='Новость 💜';message.entities=[{type:'custom_emoji',offset:8,length:2,custom_emoji_id:'1234'}];
  message.reply_to_message={text:'Рассылка TinerEX: пришлите сообщение ответом',from:{is_bot:true}};
  await broadcastWebhook({message},env,{sheet,bot});
  assert.equal(calls[0].method,'sendMessage');
  assert.deepEqual(calls[0].body.entities,message.entities);
  assert.equal(calls[0].body.text,message.text);
  assert.equal(records[0].action,'broadcast_test');
  assert.deepEqual(records[0].p.text.entities,message.entities);
  assert.equal(records[0].p.text.kind,'entities');
  assert.equal(calls.at(-1).body.reply_markup.inline_keyboard[0][0].callback_data,'bc:start:tg2_6088315974_10');
  records.length=0;
  await broadcastWebhook({callback_query:{id:'c',from:{id:1246079025},message:{chat:{id:1246079025}},data:'bc:start:tg2_6088315974_10'}},env,{sheet,bot});
  assert.equal(records.length,0);
  await broadcastWebhook({callback_query:{id:'d',from:{id:6088315974},message:{chat:{id:6088315974},message_id:11},data:'bc:start:tg2_6088315974_10'}},env,{sheet,bot});
  assert.equal(records[0].action,'broadcast_start');
});

test('broadcast queue copies the tested bot message and keeps open-app button',async()=>{
  const {runBroadcast}=await import('../cloudflare-worker/src/broadcast.js');
  const originalFetch=globalThis.fetch;let sent;
  globalThis.fetch=async(url,options)=>{sent={url:String(url),body:JSON.parse(options.body)};return answer({ok:true})};
  try{
    await runBroadcast(env,async(e,action)=>action==='broadcast_batch'?{text:{kind:'copy',chatId:'6088315974',messageId:99},items:[{row:2,token:'t',userId:'123'}]}:{ok:true});
    assert.ok(sent.url.endsWith('/copyMessage'));
    assert.equal(sent.body.message_id,99);
    assert.equal(sent.body.from_chat_id,'6088315974');
    assert.equal(sent.body.chat_id,'123');
    assert.ok(sent.body.reply_markup.inline_keyboard[0][0].web_app.url);
    assert.equal(sent.body.text,undefined);
  }finally{globalThis.fetch=originalFetch;}
});

test('photo broadcast keeps custom emoji IDs and UTF-16 offsets in preview and delivery',async()=>{
 const {broadcastWebhook,runBroadcast}=await import('../cloudflare-worker/src/broadcast.js');
 const entities=[{type:'custom_emoji',offset:3,length:2,custom_emoji_id:'987654321'}],records=[],calls=[];
 const message={message_id:20,from:{id:6088315974},chat:{id:6088315974},photo:[{file_id:'photo'}],caption:'Hi 💜',caption_entities:entities,reply_to_message:{text:'Рассылка TinerEX: пришлите сообщение',from:{is_bot:true}}};
 await broadcastWebhook({message},env,{bot:async(e,m,b)=>{calls.push({m,b});return {message_id:21,caption_entities:b.caption_entities}},sheet:async(e,a,p)=>{records.push(p);return {}}});
 assert.equal(calls[0].m,'sendPhoto');assert.deepEqual(calls[0].b.caption_entities,entities);
 const originalFetch=globalThis.fetch;let delivered;
 globalThis.fetch=async(url,options)=>{delivered=JSON.parse(options.body);assert.ok(String(url).endsWith('/sendPhoto'));return answer({ok:true})};
 try {
   await runBroadcast(env,async(e,a)=>a==='broadcast_batch'?{text:records[0].text,items:[{row:2,token:'t',userId:'777'}]}:{ok:true});
   assert.deepEqual(delivered.caption_entities,entities);
   assert.equal(delivered.caption,'Hi 💜');
 }finally{globalThis.fetch=originalFetch}
});

test('stripped premium emojis never enable broadcast confirmation',async()=>{
 const {broadcastWebhook}=await import('../cloudflare-worker/src/broadcast.js');
 const calls=[],records=[];
 await broadcastWebhook({message:{message_id:1,from:{id:6088315974},chat:{id:6088315974},text:'💜',entities:[{type:'custom_emoji',offset:0,length:2,custom_emoji_id:'123'}],reply_to_message:{text:'Рассылка TinerEX: пришлите сообщение',from:{is_bot:true}}}},env,{bot:async(e,m,b)=>{calls.push(b);return {message_id:9}},sheet:async(e,a,p)=>{records.push(p)}});
 assert.equal(records.length,0);
 assert.ok(calls.at(-1).text.includes('Telegram убрал Premium'));
 assert.equal(calls.at(-1).reply_markup,undefined);
});

test('daily reminder scheduler checks the cycle and settles each delivery independently',async()=>{
 const {runCaseReminders}=await import('../cloudflare-worker/src/case-reminders.js');
 const originalFetch=globalThis.fetch,sent=[],settled=[];
 globalThis.fetch=async(url,options)=>{sent.push(JSON.parse(options.body));return answer(sent.length===1?{ok:true}:{ok:false,error_code:429,parameters:{retry_after:120}})};
 const sheet=async(e,action,p)=>{
   if(action==='case_reminder_batch') return {items:[1,2,3].map(row=>({row,userId:String(row),token:String(row)}))};
   if(action==='case_reminder_check') return {valid:p.row!==2};
   settled.push(p);
 };
 try {
   await runCaseReminders({...env,BOX_ENABLED:'1'},sheet);
   assert.equal(sent.length,2);
   assert.deepEqual(settled.map(item=>item.status),['sent','pending']);
   assert.ok(settled[1].retryAt>Date.now()+110000);
   assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url,env.FRONTEND_URL);
   sent.length=0;
   await runCaseReminders({...env,BOX_ENABLED:'0'},()=>{throw new Error('should not read')});
   assert.equal(sent.length,0);
 }finally{globalThis.fetch=originalFetch}
});

test('gift accounting API and bot command keep accruals private and admin-only',async()=>{
  const originalFetch=globalThis.fetch;
  let credited=false,notifications=0,accountingCalls=0;
  globalThis.fetch=async(input,options={})=>{
    const url=String(input);
    if(url.includes('script.google.com')) {
      const {action,payload}=JSON.parse(JSON.parse(options.body).signed);
      assert.equal(String(payload.adminId),'6088315974');
      if(action==='gift_admin') return answer({ok:true,data:{reserve_kopecks:0,pending:1,orders:[]}});
      assert.equal(action,'gift_accounting');accountingCalls++;
      assert.equal(payload.code,'123456');assert.equal(payload.purchaseUah,'60');assert.equal(payload.feesUah,'1');
      const already=credited;credited=true;
      return answer({ok:true,data:{code:'123456',user_id:'123456789',gift_kopecks:340,profit_kopecks:1700,already}});
    }
    if(url.includes('/sendMessage')) {
      const message=JSON.parse(options.body);
      if(String(message.chat_id)==='123456789') {notifications++;assert.match(message.text,/3\.40/);}
      return answer({ok:true,result:{message_id:1}});
    }
    throw new Error(`Unexpected ${url}`);
  };
  try {
    assert.equal((await worker.fetch(request('/api/admin/gift-accounting'),env)).status,403);
    assert.equal(accountingCalls,0);
    assert.equal((await worker.fetch(request('/api/admin/gift-accounting',{init:initData(6088315974)}),env)).status,200);
    const options={method:'POST',init:initData(6088315974),body:JSON.stringify({purchaseUah:'60',feesUah:'1'})};
    assert.equal((await worker.fetch(request('/api/admin/gift-accounting/123456',options),env)).status,400);
    assert.equal((await worker.fetch(request('/api/admin/gift-accounting/123456',options),env)).status,400);
    assert.equal(notifications,0);
    const response=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message:{from:{id:6088315974},chat:{id:6088315974},text:'/cost 123456 60 1'}})}),env);
    assert.equal(response.status,200);assert.equal(notifications,0);assert.equal(accountingCalls,0);
    const outsider=await worker.fetch(new Request('https://tinerex-api.example.workers.dev/telegram/webhook',{method:'POST',headers:{'X-Telegram-Bot-Api-Secret-Token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify({message:{from:{id:111111},chat:{id:111111},text:'/cost 123456 60 1'}})}),env);
    assert.equal(outsider.status,200);assert.equal(accountingCalls,0);
  } finally {globalThis.fetch=originalFetch;}
});

test('durable notifications settle each recipient independently and retain the lease',async()=>{
  const {runGiftNotifications}=await import('../cloudflare-worker/src/surprise-gifts.js');
  const items=['6088315974','1246079025'].map(chat_id=>({id:'gift:123456:'+chat_id,lease:'lease-'+chat_id,method:'sendMessage',body:{chat_id,text:'Gift'}}));
  const sent=[],settled=[];
  await runGiftNotifications(env,{sheet:async(_env,action,payload)=>{
    if(action==='notify_claim')return {items};
    assert.equal(action,'notify_settle');settled.push(payload);return {ok:true};
  },bot:async(_env,method,body)=>{sent.push(body);if(body.chat_id==='1246079025')throw new Error('offline');}});
  assert.equal(sent.length,2);
  assert.equal(settled.find(item=>item.id.endsWith('6088315974')).status,'sent');
  assert.equal(settled.find(item=>item.id.endsWith('1246079025')).status,'pending');
  for(const item of settled)assert.equal(item.lease,'lease-'+item.id.split(':').at(-1));
});

test('maintenance blocks user API actions before Sheets and shows a dedicated session to users',async()=>{
  const original=globalThis.fetch;globalThis.fetch=async()=>{throw Error('Must not reach Sheets');};
  const paused={...env,RUNTIME_STATE:{get:async()=>({enabled:true})}};
  try{
    const session=await worker.fetch(request('/api/session'),paused);assert.equal(session.status,200);assert.equal((await session.json()).maintenance,true);
    for(const path of ['/api/cases/open','/api/inventory/123456/withdraw','/api/orders','/api/admin/maintenance']){
      const r=await worker.fetch(request(path,{method:'POST',body:'{}'}),paused);assert.equal(r.status,503);assert.equal((await r.json()).code,'MAINTENANCE');
    }
    for(const id of [6088315974,1246079025]){
      const r=await worker.fetch(request('/api/session',{init:initData(id)}),paused);const data=await r.json();assert.equal(r.status,200);assert.equal(data.isAdmin,true);assert.notEqual(data.maintenance,true);
      const status=await worker.fetch(request('/api/maintenance',{init:initData(id)}),paused);assert.deepEqual((await status.json()).allowed,true);
    }
  }finally{globalThis.fetch=original;}
});
test('only signed administrators can change maintenance; settings persist before edge state',async()=>{
  const original=globalThis.fetch,calls=[];
  const configured={...env,RUNTIME_STATE:{get:async()=>({enabled:false}),put:async(key,value)=>calls.push({key,value:JSON.parse(value)})}};
  globalThis.fetch=async(input,options)=>{const signed=JSON.parse(JSON.parse(options.body).signed);calls.push(signed);return answer({ok:true,data:{enabled:signed.payload.enabled,updatedAt:'now'}});};
  try{
    const outsider=await worker.fetch(request('/api/admin/maintenance',{method:'POST',body:JSON.stringify({enabled:true})}),configured);assert.equal(outsider.status,403);assert.equal(calls.length,0);
    for(const id of [6088315974,1246079025]){
      const r=await worker.fetch(request('/api/admin/maintenance',{method:'POST',init:initData(id),body:JSON.stringify({enabled:true})}),configured);assert.equal(r.status,200);assert.equal((await r.json()).maintenance,true);
    }
    assert.equal(calls[0].action,'maintenance_set');assert.equal(calls[1].key,'maintenance');assert.equal(calls[1].value.enabled,true);
    const before=calls.length;const invalid=await worker.fetch(request('/api/admin/maintenance',{method:'POST',init:initData(6088315974),body:JSON.stringify({enabled:'false'})}),configured);assert.equal(invalid.status,400);assert.equal(calls.length,before);
  }finally{globalThis.fetch=original;}
});
