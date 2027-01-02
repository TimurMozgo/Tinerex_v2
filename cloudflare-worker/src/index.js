import {maintenanceEnabled,maintenanceError,setMaintenance} from './maintenance.js';
import {sendAutomaticGift,runAutomaticGifts} from './automatic-gifts.js';
import {inspectGiftRetries,prepareGiftRetry} from './gift-retry.js';
import {runCourtesyGift} from './courtesy-gift.js';
import {salesStats} from './sales-stats.js';
import {purchaseReport} from './purchase-report.js';
import {RELEASE} from './release.js';
import {starsWalletWebhook,STARS_PAYMENTS_RELEASE} from './stars-wallet.js';
import {runNotifications} from './notifications.js';
import {runCaseReminders} from './case-reminders.js';
import {fragmentStarsRate,fragmentQuoteStars,fragmentQuoteUah,fragmentStarsPrice,starsFeeUah} from './fragment-stars.js';
import {setBuyRate,buyRateHistory,recordOrderCost,rateAt,parseCostAmount,getOrderCost,ensureOrderCost,setOrderCostUsd} from './profit.js';
import {randomBelow,runGiftNotifications} from './surprise-gifts.js';
import {broadcastApi,runBroadcast,broadcastWebhook} from './broadcast.js';
import {d1Enabled,d1Action,runD1Reports} from './d1-store.js';
import {purchaseLimits,savePurchaseLimits,checkPurchaseLimit} from './purchase-limits.js';
import {adjustRex,parseRexAmount} from './rex-adjust.js';
import {activePromos,savePromo,promoLooksTooLow,normalUnitUah} from './promo-prices.js';
const encoder = new TextEncoder();
const validAssets = new Set(['USDT','GRAM']);
const fixedNetwork = {GRAM:'TON'};
const adminIds = env => new Set(String(env.ADMIN_IDS || '').split(',').map(id => id.trim()).filter(Boolean));
const boxEnabled = env => env.BOX_ENABLED === '1';
const marketAssets = ['GRAM'];
let marketCache = {until:0,prices:null,inflight:null,errors:{}};

function bytesToHex(bytes) { return [...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join(''); }
function base64url(bytes) { return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }
async function hmac(key,data) {
  const imported=await crypto.subtle.importKey('raw',typeof key==='string'?encoder.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC',imported,encoder.encode(data)));
}
function equalHex(left,right) {
  if (!/^[0-9a-f]{64}$/i.test(left || '') || left.length!==right.length) return false;
  let diff=0;for(let i=0;i<right.length;i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);
  return diff===0;
}
async function telegramUser(request,env) {
  const raw=request.headers.get('X-Telegram-Init-Data') || '';
  if (!raw || raw.length>8192) throw new Error('Откройте приложение внутри Telegram.');
  const params=new URLSearchParams(raw);
  const hash=params.get('hash');
  const authDate=Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDate) || Math.abs(Date.now()/1000-authDate)>86400) throw new Error('Авторизация Telegram устарела. Откройте приложение заново.');
  params.delete('hash');
  const check=[...params.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${key}=${value}`).join('\n');
  const secret=await hmac('WebAppData',env.BOT_TOKEN);
  if (!equalHex(hash,bytesToHex(await hmac(secret,check)))) throw new Error('Неверная подпись Telegram.');
  const user=JSON.parse(params.get('user') || 'null');
  if (!user || !Number.isSafeInteger(user.id) || user.id<=0) throw new Error('Профиль Telegram не найден.');
  return {user,startParam:params.get('start_param') || ''};
}
function cors(origin,env) {
  return origin===env.FRONTEND_ORIGIN ? {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, X-Telegram-Init-Data','Vary':'Origin'} : {};
}
function json(data,status=200,headers={}) { return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers}}); }
function bad(message,status=400,headers={}) {return json({error:message},status,headers);}
function requireConfig(env) {
  if (!env.BOT_TOKEN || !env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_SECRET || !env.TELEGRAM_WEBHOOK_SECRET) throw new Error('Сервер ещё не настроен.');
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(env.APPS_SCRIPT_URL)) throw new Error('Адрес Apps Script некорректен.');
}
async function sheet(env,action,payload) {
  if(d1Enabled(env))return d1Action(env,action,payload);
  return appsScript(env,action,payload);
}
async function appsScript(env,action,payload) {
  const started=Date.now();
  try {
  const signed=JSON.stringify({issuedAt:Date.now(),action,payload}).replace(/[\u007f-\uffff]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
  const signature=base64url(await hmac(env.APPS_SCRIPT_SECRET,signed));
  const response=await fetch(env.APPS_SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({signed,signature}),redirect:'follow',signal:AbortSignal.timeout(action==='stars_topup_check'?6000:25000)});
  if (!response.ok) throw new Error('Google Таблица временно недоступна.');
  const result=await response.json();
  if (!result.ok) {if(result.error==='MAINTENANCE')throw maintenanceError();throw new Error(result.error || 'Не удалось записать данные в таблицу.');}
  return result.data;
  } finally { console.log(JSON.stringify({event:"apps_script_timing",action,durationMs:Date.now()-started})); }
}
async function bot(env,method,body) {
  const response=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{method:'POST',body:body instanceof FormData?body:JSON.stringify(body),headers:body instanceof FormData?{}:{'Content-Type':'application/json'},signal:AbortSignal.timeout(method==='answerPreCheckoutQuery'?3000:20000)});
  const data=await response.json();
  if (!response.ok || !data.ok) {const error=new Error(`Telegram ${method}: ${String(data.description || 'ошибка').slice(0,120)}`);error.telegramRejected=response.status>=400 && response.status<500 && data.ok===false && Number(data.error_code)>=400 && Number(data.error_code)<500;throw error;}
  return data.result;
}
const referralAvatarLifetimeSeconds=4*60*60;
function referralAvatarSignatureInput(referrerId,userId,username,expires) {
  return `referral-avatar:v2:${referrerId}:${userId}:${username}:${expires}`;
}
async function referralAvatarUrl(request,env,referrerId,userId,username,expires) {
  const url=new URL(`/api/referral/avatar/${userId}`,request.url);
  url.searchParams.set('referrer',referrerId);
  url.searchParams.set('username',username);
  url.searchParams.set('expires',String(expires));
  url.searchParams.set('signature',bytesToHex(await hmac(env.APPS_SCRIPT_SECRET,referralAvatarSignatureInput(referrerId,userId,username,expires))));
  return url.href;
}
async function referralAvatarImage(url) {
  const image=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if (!image.ok) return null;
  const contentType=(image.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
  if (!['image/jpeg','image/png','image/webp'].includes(contentType)) return null;
  const bytes=await image.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength>512000) return null;
  return new Response(bytes,{headers:{'Content-Type':contentType,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'}});
}
async function referralAvatar(request,env,url) {
  const userId=/^\/api\/referral\/avatar\/(\d{1,20})$/.exec(url.pathname)?.[1];
  const referrerId=url.searchParams.get('referrer') || '';
  const username=url.searchParams.get('username') || '';
  const expires=Number(url.searchParams.get('expires'));
  const signature=url.searchParams.get('signature');
  const now=Math.floor(Date.now()/1000);
  if (request.method!=='GET' || !userId || !Number.isSafeInteger(Number(userId)) || !/^\d{1,20}$/.test(referrerId) || (username && !/^[A-Za-z0-9_]{5,32}$/.test(username)) || !Number.isSafeInteger(expires) || expires<now || expires>now+referralAvatarLifetimeSeconds || !signature) return bad('Фото недоступно.',403);
  const expected=bytesToHex(await hmac(env.APPS_SCRIPT_SECRET,referralAvatarSignatureInput(referrerId,userId,username,expires)));
  if (!equalHex(signature,expected)) return bad('Фото недоступно.',403);
  if (username) {
    try {
      const publicPhoto=await referralAvatarImage(`https://t.me/i/userpic/320/${username}.jpg`);
      if (publicPhoto) return publicPhoto;
    } catch {}
  }
  const photos=await bot(env,'getUserProfilePhotos',{user_id:Number(userId),limit:1});
  const first=photos.photos?.[0]?.[0];
  if (!first?.file_id) return new Response(null,{status:404,headers:{'Cache-Control':'private, max-age=300'}});
  const file=await bot(env,'getFile',{file_id:first.file_id});
  if (!file.file_path || !/^[A-Za-z0-9_./-]+$/.test(file.file_path) || file.file_path.includes('..')) throw new Error('Фото Telegram недоступно.');
  const photo=await referralAvatarImage(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${file.file_path}`);
  if (!photo) throw new Error('Фото Telegram недоступно.');
  return photo;
}
function validMoney(value) {return Number.isFinite(value) && value>0 && value<=10000000 && Math.abs(Math.round(value*100)-value*100)<1e-7;}
async function marketPrices() {
  if (marketCache.prices && Date.now()<marketCache.until) return marketCache.prices;
  if (marketCache.inflight) return marketCache.inflight;
  marketCache.inflight=(async()=>{
    const prices={},errors={};
    await Promise.all(marketAssets.map(async asset=>{
      const sources=[
        {name:'Bybit',url:`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${asset}USDT`,read:data=>data.retCode===0 && data.result?.category==='spot' && data.result.list?.[0]?.symbol===`${asset}USDT` && data.result.list[0].ask1Price},
        {name:'Gate',url:`https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${asset}_USDT`,read:data=>Array.isArray(data) && data[0]?.currency_pair===`${asset}_USDT` && data[0].lowest_ask},
        {name:'MEXC',url:`https://api.mexc.com/api/v3/ticker/bookTicker?symbol=${asset}USDT`,read:data=>data.symbol===`${asset}USDT` && data.askPrice}
      ];
      const quotes=await Promise.all(sources.map(async source=>{
        try {
          const response=await fetch(source.url,{signal:AbortSignal.timeout(5000)});
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const price=Number(source.read(await response.json()));
          if (!Number.isFinite(price) || price<=0) throw new Error('No valid spot ask');
          return {usd_price:price,source:source.name,stale:false,updated_at:Date.now()};
        } catch(error) {errors[`${asset}_${source.name}`]=String(error.message || error).slice(0,120);return null;}
      }));
      prices[asset]=quotes.find(Boolean) || null;
    }));
    marketCache={prices,errors,until:Date.now()+(Object.values(prices).every(Boolean)?180000:30000),inflight:null};
    return prices;
  })();
  return marketCache.inflight;
}
const settingsFlights=new WeakMap();
function rateSettings(env) {
  if(settingsFlights.has(env)) return settingsFlights.get(env);
  const flight=sheet(env,'settings',{}).finally(()=>settingsFlights.delete(env));
  settingsFlights.set(env,flight);return flight;
}
async function rates(env,section='all',options={}) {
  const promos=options.ignorePromo?{}:await activePromos(env);
  const [settings,live,stars,limits]=await Promise.all([rateSettings(env),section==='stars'?{}:marketPrices(),section==='crypto' || promos.STARS?{}:fragmentStarsRate().catch(()=>({starsUsdtPerStar:0,starsFeeUah:3,starsPriceSource:'unavailable',starsPricingVersion:3})),purchaseLimits(env)]);
  if (!(settings.usdUahRate>0)) throw new Error('Курс UAH/USDT ещё не задан.');
  const prices={USDT:{usd_price:1,source:'fixed',stale:false}};
  for (const asset of marketAssets) {
    const price=Number(settings.assetPrices?.[asset]);
    prices[asset]=live[asset] || (Number.isFinite(price) && price>0 ? {usd_price:price,source:'admin',stale:false} : null);
  }
  const sellUsdUah=settings.usdUahRate,promo={};
  let starsRate=stars;
  // Promo prices replace only their own asset's unit price; the USD rate above stays untouched.
  if (section!=='crypto' && promos.STARS) {
    promo.STARS=promos.STARS;
    starsRate={starsUsdtPerStar:promos.STARS.priceUah/sellUsdUah,starsFeeUah:3,starsPriceSource:'promo',starsPricingVersion:3,starsPromoUah:promos.STARS.priceUah};
  }
  if (section!=='stars' && promos.GRAM) {
    promo.GRAM=promos.GRAM;
    prices.GRAM={usd_price:promos.GRAM.priceUah/sellUsdUah,source:'promo',stale:false};
  }
  return {usdUahRate:settings.usdUahRate,sellUsdUah,cashbackPercent:settings.cashbackPercent || 0,...starsRate,tinerexPerUah:10,prices,limits,promo,card:settings.card};
}
// USD we pay for this order at purchase (Fragment price for Stars, coin price for crypto); null when unknown.
async function orderCostUsd(env,asset,current,amount,rate) {
  try {
    if (asset==='USDT') return amount;
    if (asset==='STARS') {
      try {return (await fragmentStarsPrice(current.stars)).usd;} catch {if (rate.promo?.STARS) return null;}
      return Math.max(0,current.uahAmount-starsFeeUah)/rate.sellUsdUah;
    }
    const real=rate.promo?.[asset]?await rates(env,'crypto',{ignorePromo:true}):rate;
    const price=real.prices?.[asset]?.usd_price;
    return price>0?amount*price:null;
  } catch {return null;}
}
function quote(asset,uah,rate) {
  if (!validMoney(uah)) throw new Error('Введите сумму в UAH.');
  if (asset==='STARS') {
    return fragmentQuoteUah(uah,rate);
  }
  if (!validAssets.has(asset)) throw new Error('Актив не найден.');
  const price=rate.prices[asset]?.usd_price;
  if (!(price>0)) throw new Error('Курс этого актива временно недоступен.');
  const promoUah=rate.promo?.[asset]?.priceUah;
  const cryptoAmount=promoUah>0 ? Math.floor((uah/promoUah)*1e8+1e-6)/1e8 : Math.floor((uah/rate.sellUsdUah/price)*1e8+1e-6)/1e8;
  checkPurchaseLimit(asset,cryptoAmount,rate.limits);
  return {asset,uahAmount:uah,cryptoAmount};
}
function quoteStars(rawStars,rate) {
  return fragmentQuoteStars(rawStars,rate);
}
function quoteCoins(asset,rawAmount,rate) {
  if (!validAssets.has(asset)) throw new Error('Актив не найден.');
  const raw=String(rawAmount || '').trim();
  if (!/^\d+(?:\.\d{1,8})?$/.test(raw)) throw new Error('Введите количество монет, до 8 знаков после запятой.');
  const cryptoAmount=Number(raw);
  const price=rate.prices[asset]?.usd_price;
  if (!(price>0)) throw new Error('Курс этого актива временно недоступен.');
  if (!(cryptoAmount>0) || cryptoAmount>10000000000 || !(rate.sellUsdUah>0)) throw new Error('Проверьте количество монет.');
  const promoUah=rate.promo?.[asset]?.priceUah;
  const uahAmount=promoUah>0 ? Math.ceil(cryptoAmount*promoUah*100-1e-7)/100 : Math.ceil(cryptoAmount*price*rate.sellUsdUah*100-1e-7)/100;
  if (!validMoney(uahAmount)) throw new Error('Сумма в UAH выходит за допустимые пределы.');
  checkPurchaseLimit(asset,cryptoAmount,rate.limits);
  return {asset,uahAmount,cryptoAmount};
}
function validRecipient(asset,network,recipient) {
  if (asset==='STARS') return network==='TELEGRAM' && /^@[A-Za-z0-9_]{5,32}$/.test(recipient);
  if (asset==='USDT') {
    if (network==='TRC20') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(recipient);
    if (network==='BEP20') return /^0x[a-fA-F0-9]{40}$/.test(recipient);
    if (network==='TON') return /^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/.test(recipient);
    return false;
  }
  return network===fixedNetwork[asset] && recipient.length>=3 && recipient.length<=200;
}
function emptyCase() {return {server_now:Date.now(),next_free_at:Date.now()+86400000,bonus_opens:0,florcoin_balance_tenths:0,case_costs_tenths:{spark:500,pulse:1000,legend:2500},prize_balances:{NIKO:0,DOGS:0,GRAM:0},case_minimums:{NIKO:1000,DOGS:100,GRAM:2},withdrawals:[],inventory:[],history:[]};}
function publicRates(rate) {const {card,...rest}=rate;return rest;}
function appShell(identity,env,data,sessionDeferred=false) {
  delete data.user.gift_wallet;
  const caseData={...emptyCase(),bonus_opens:data.user.bonus_opens || 0,florcoin_balance_tenths:data.user.florcoin_balance_tenths || 0};
  return {release:RELEASE,referralProgress:data.referralProgress || null,referralEarned:data.referralEarned||0,user:data.user,invited:data.invited || 0,referrals:data.referrals || [],orders:data.orders || [],rewardPending:data.rewardPending || [],rates:{sellUsdUah:0,starsUsdtPerStar:0,starsFeeUah:3,starsPricingVersion:3,prices:{}},ratesDeferred:true,availability:{online:false,until:0},case:caseData,caseDeferred:boxEnabled(env),sessionDeferred,boxEnabled:boxEnabled(env),isAdmin:adminIds(env).has(String(identity.user.id)),card:'',botUsername:env.BOT_USERNAME || '',supportUsername:env.SUPPORT_USERNAME || 'TinerexSupportBot',minOrder:100};
}
async function webApi(request,env,path,ctx) {
  const identity=await telegramUser(request,env);
  const isAdmin=adminIds(env).has(String(identity.user.id));
  const maintenance=(!isAdmin || path==='/api/maintenance')?await maintenanceEnabled(env):false;
  if(path==='/api/maintenance' && request.method==='GET')return {maintenance,allowed:isAdmin};
  if(maintenance&&!isAdmin&&path!=='/api/session')throw maintenanceError();
  const url=new URL(request.url);
  if (path==='/api/session' && request.method==='GET') {
    const user=identity.user;
    return {...appShell(identity,env,{user:{tg_id:String(user.id),first_name:String(user.first_name || ''),username:String(user.username || ''),florcoin_balance_tenths:0,bonus_opens:0}},true),maintenance};
  }
  if (path==='/api/bootstrap') {
    const data=await sheet(env,'bootstrap',identity);
    const expires=Math.floor(Date.now()/1000)+referralAvatarLifetimeSeconds;
    data.referrals=await Promise.all((data.referrals || []).map(async person=>{
      const userId=String(person.tg_id || '');
      const username=String(person.username || '');
      return /^\d{1,20}$/.test(userId) ? {...person,avatar_url:await referralAvatarUrl(request,env,String(identity.user.id),userId,/^[A-Za-z0-9_]{5,32}$/.test(username)?username:'',expires)} : person;
    }));
    return appShell(identity,env,data);
  }
  if (path==='/api/rates') return publicRates(await rates(env));
  if(path==='/api/stars/rates') return publicRates(await rates(env,'stars'));
  if(path==='/api/crypto/rates') return publicRates(await rates(env,'crypto'));
  if (path==='/api/referral/share' && request.method==='POST') {
    const username=String(env.BOT_USERNAME || '').replace(/^@/,'');
    if (!/^[A-Za-z0-9_]{5,32}$/.test(username)) throw new Error('Ссылка приглашения пока недоступна.');
    const referralUrl=`https://t.me/${username}?startapp=ref_${identity.user.id}`;
    const photoUrl=new URL('assets/referral-banner.jpg?v=20270102-gold',env.FRONTEND_URL).toString();
    return bot(env,'savePreparedInlineMessage',{
      user_id:identity.user.id,
      result:{type:'photo',id:`ref_${identity.user.id}`,photo_url:photoUrl,thumbnail_url:photoUrl,photo_width:1068,photo_height:523,title:'TinerEX — Stars и криптовалюта',caption:'Звёзды взял — кешбек забрал.\nДруга позвал — кейс достал! 🎁\n\nПокупайте звёзды и криптовалюту за гривны.\n⭐ Звёзды до 30% дешевле, чем в Telegram',reply_markup:{inline_keyboard:[[{text:'Открыть бесплатный кейс',url:referralUrl}]]}},
      allow_user_chats:true,allow_group_chats:true,allow_channel_chats:true
    });
  }
  if (path.startsWith('/api/admin/')) {
    if (!adminIds(env).has(String(identity.user.id))) throw new Error('Нет доступа к админке.');
    if (path.startsWith('/api/admin/broadcast')) return broadcastApi(request,env,identity,path,{sheet,bot,isImage});
    if(path==='/api/admin/purchases'&&request.method==='GET'){const query=new URL(request.url).searchParams;return purchaseReport(env,query.get('from')||'',query.get('to')||'');}
    if(path==='/api/admin/sales-stats'&&request.method==='GET')return salesStats(env,Number(new URL(request.url).searchParams.get('days')||0));
    if(path==='/api/admin/maintenance' && request.method==='POST') {
      const input=await request.json();
      return setMaintenance(env,identity.user.id,input.enabled,sheet);
    }
    if (path==='/api/admin/settings' && request.method==='GET') {
      const settings=await sheet(env,'settings',{});
      return {maintenance:settings.maintenance===true,card:settings.card,usdUahRate:settings.usdUahRate,cashbackPercent:settings.cashbackPercent,assetPrices:settings.assetPrices,limits:await purchaseLimits(env),promo:await activePromos(env),buyRate:(await buyRateHistory(env)).at(-1)||null};
    }
    if (path==='/api/admin/rex-adjust' && request.method==='POST') {
      if (!d1Enabled(env)) throw new Error('Выдача REX работает только с базой D1.');
      const input=await request.json();
      const amount=parseRexAmount(input.amount);
      const result=await d1Action(env,(book,data)=>adjustRex(book,data),{adminId:identity.user.id,user:input.user,amount,note:input.note});
      console.log('rex adjust',result.userId,result.amount,'by',identity.user.id);
      return result;
    }
    if (path==='/api/admin/buy-rate' && request.method==='POST') {
      const input=await request.json();
      const saved=await setBuyRate(env,input.rate,identity.user.id);
      console.log('buy rate',saved.rate,'by',identity.user.id);
      return saved;
    }
    if (path==='/api/admin/promo' && request.method==='POST') {
      const input=await request.json(),asset=String(input.asset || '');
      if (input.enabled===true && input.confirm!==true) {
        // Typo guard: a price far below the normal one needs an explicit confirmation.
        const normalRate=await rates(env,asset==='STARS'?'stars':'crypto',{ignorePromo:true}).catch(()=>null);
        const normal=normalRate?normalUnitUah(asset,normalRate):0;
        if (normalRate && promoLooksTooLow(asset,Number(input.priceUah),normalRate)) return {needsConfirm:true,normalPrice:Math.round(normal*10000)/10000,message:`Цена ${input.priceUah} ₴ более чем на 30% ниже обычной (${Math.round(normal*10000)/10000} ₴). Включить акцию?`};
      }
      const saved=await savePromo(env,asset,input,identity.user.id);
      console.log('promo',asset,saved.enabled?`on ${saved.priceUah} until ${new Date(saved.until).toISOString()}`:'off','by',identity.user.id);
      return saved;
    }
    if (path==='/api/admin/purchase-limits' && request.method==='POST') {
      const input=await request.json();
      return savePurchaseLimits(env,String(input.asset || ''),input.minCoin,input.maxCoin);
    }
    const operationPath=/^\/api\/admin\/operations\/(order|gift)\/(\d{6})\/(claim|release)$/.exec(path);
    if(operationPath && request.method==='POST') return sheet(env,'operator_'+operationPath[3],{adminId:identity.user.id,kind:operationPath[1],code:operationPath[2]});
    if (path==='/api/admin/gift-accounting' && request.method==='GET') return sheet(env,'gift_admin',{adminId:identity.user.id});
    if(path==='/api/admin/gifts/recheck'&&request.method==='GET')return inspectGiftRetries(env,{sheet,bot},identity.user.id);
    const retryGiftPath=/^\/api\/admin\/gifts\/(\d{6})\/retry$/.exec(path);
    if(retryGiftPath&&request.method==='POST') {
      const item=await prepareGiftRetry(env,{sheet,bot},identity.user.id,retryGiftPath[1],await request.json());
      const task=sendAutomaticGift(env,{sheet,bot},item.code,item.actorId).catch(()=>console.warn('Requested gift retry interrupted; durable state retained'));
      if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
      return {scheduled:true,code:item.code};
    }
    const giftPath=/^\/api\/admin\/gift-accounting\/(\d{6})$/.exec(path);
    if(giftPath && request.method==='POST') {
      throw new Error('Кешбэк в гривнах отключён. За выполненные покупки начисляется 2% в REX.');
    }
    const giftFinishPath=/^\/api\/admin\/gifts\/(\d{6})\/(delivered|rejected)$/.exec(path);
    if(giftFinishPath?.[2]==='delivered' && request.method==='POST') throw new Error('Подтвердите отправку подарка в боте TinerEX.');
    if(giftFinishPath && request.method==='POST') return finishSurpriseGift(env,identity.user.id,giftFinishPath[1],giftFinishPath[2],await request.json());
    if (path==='/api/admin/card' && request.method==='POST') {
      const input=await request.json();
      const card=String(input.card || '').replace(/\s/g,'');
      if (!/^\d{16,19}$/.test(card)) throw new Error('Номер карты должен содержать 16–19 цифр.');
      const result=await sheet(env,'admin_setting',{adminId:identity.user.id,key:'MY_BANK_CARD',value:card});
      return {card:result.value};
    }
    if (path==='/api/admin/rate' && request.method==='POST') {
      const input=await request.json();
      const value=Number(input.usdUahRate);
      if (!Number.isFinite(value) || value<1 || value>1000 || Math.abs(value*100-Math.round(value*100))>1e-7) throw new Error('Введите курс от 1 до 1000, до двух знаков после запятой.');
      await sheet(env,'admin_setting',{adminId:identity.user.id,key:'USD_UAH_RATE',value:String(value)});
      return {rates:publicRates(await rates(env))};
    }
    if (path==='/api/admin/asset-price' && request.method==='POST') {
      const input=await request.json();
      const asset=String(input.asset || '');
      const value=String(input.usdPrice || '').trim().replace(',','.');
      if (asset!=='GRAM' || !/^\d+(?:\.\d{1,10})?$/.test(value) || !(Number(value)>0) || Number(value)>1000000) throw new Error('Введите цену в USD больше нуля, до 10 знаков после запятой.');
      const result=await sheet(env,'admin_setting',{adminId:identity.user.id,key:`ASSET_USD_${asset}`,value});
      return {asset,usdPrice:Number(result.value)};
    }
    if (path==='/api/admin/pricing' && request.method==='POST') {
      const input=await request.json();
      const value=Number(input.cashbackPercent);
      if (!Number.isFinite(value) || value<0 || value>=50 || Math.abs(value*10-Math.round(value*10))>1e-7) throw new Error('Введите кешбэк от 0 до 49,9%, до одного знака после запятой.');
      await sheet(env,'admin_setting',{adminId:identity.user.id,key:'CASHBACK_PERCENT',value:String(value)});
      return {rates:publicRates(await rates(env))};
    }
    if (path==='/api/admin/box' && request.method==='GET') return sheet(env,'case_admin',{adminId:identity.user.id});
    if (path==='/api/admin/case-costs' && request.method==='POST') return sheet(env,'case_costs',{adminId:identity.user.id,costs:await request.json()});
    if (path==='/api/admin/case-minimums' && request.method==='POST') return sheet(env,'case_minimums',{adminId:identity.user.id,minimums:await request.json()});
    const prizePath=/^\/api\/admin\/case-prizes\/(daily|spark|pulse|legend|crown)$/.exec(path);
    if (prizePath && request.method==='POST') return sheet(env,'case_prizes',{adminId:identity.user.id,boxId:prizePath[1],prizes:(await request.json()).prizes});
    const withdrawalPath=/^\/api\/admin\/case-withdrawals\/(\d{6})\/(delivered|rejected)$/.exec(path);
    if (withdrawalPath && request.method==='POST') {
      const result=await sheet(env,'case_finish_withdrawal',{adminId:identity.user.id,id:withdrawalPath[1],result:withdrawalPath[2]});
      await notifyBoxWithdrawal(env,result.withdrawal,identity.user.id);
      return result;
    }
    throw new Error('Функция админки пока недоступна.');
  }
  if (path==='/api/stars/quote') { const rate=await rates(env,'stars'); return url.searchParams.has('stars') ? quoteStars(url.searchParams.get('stars'),rate) : quote('STARS',Number(url.searchParams.get('uah')),rate); }
  if (path==='/api/crypto/quote') {
    const rate=await rates(env,'crypto'),selectedAsset=url.searchParams.get('asset');
    return url.searchParams.has('crypto') ? quoteCoins(selectedAsset,url.searchParams.get('crypto'),rate) : quote(selectedAsset,Number(url.searchParams.get('uah')),rate);
  }
  if (path==='/api/cases/daily' && request.method==='GET') {
    if (!boxEnabled(env)) throw new Error('Бокс временно недоступен.');
    return sheet(env,'case_status',{userId:identity.user.id});
  }
  if (path==='/api/cases/prizes' && request.method==='GET') {
    if (!boxEnabled(env)) throw new Error('Бокс временно недоступен.');
    const adminId=Number(adminIds(env).values().next().value);
    if (!Number.isSafeInteger(adminId)) throw new Error('Призы пока недоступны.');
    const settings=await sheet(env,'case_admin',{adminId});
    return {pools:Object.fromEntries(Object.entries(settings.pools).map(([id,pool])=>[id,pool.map(({asset})=>({asset}))]))};
  }
  if (path==='/api/cases/open' && request.method==='POST') {
    if (!boxEnabled(env)) throw new Error('Бокс временно недоступен.');
    const input=await request.json();
    const roll=randomBelow(100),giftRoll=randomBelow(100),giftPick=randomBelow(240);
    const result=await sheet(env,'case_open',{user:identity.user,boxId:input.boxId,requestId:input.requestId,roll,giftRoll,giftPick});
    return result;
  }
  const inventoryPath=/^\/api\/inventory\/(\d{6})\/(sell|withdraw)$/.exec(path);
  if(inventoryPath && request.method==='POST') {
    const result=await sheet(env,'inventory_'+inventoryPath[2],{actorId:identity.user.id,code:inventoryPath[1]});
    if(inventoryPath[2]==='withdraw') {
      const task=sendAutomaticGift(env,{sheet,bot},result.opening.id,String(identity.user.id)).catch(()=>{});
      if(ctx?.waitUntil) ctx.waitUntil(task);else await task;
    }
    return result;
  }
  if (path==='/api/cases/withdraw' && request.method==='POST') {
    if (!boxEnabled(env)) throw new Error('Бокс временно недоступен.');
    const input=await request.json();
    const result=await sheet(env,'case_withdraw',{userId:identity.user.id,asset:input.asset,address:input.address});
    let delivered=0;
    for (const admin of adminIds(env)) {
      try {await bot(env,'sendMessage',{chat_id:admin,text:`Вывод бонусов #${result.withdrawal.id}\nКлиент ID ${identity.user.id}\n${result.withdrawal.amount} ${result.withdrawal.asset}\nTON: ${result.withdrawal.payout_address}\nПроверьте перевод перед подтверждением.`,reply_markup:{inline_keyboard:[[{text:'✅ Отправил',callback_data:`box:del:${result.withdrawal.id}`},{text:'❌ Отклонить',callback_data:`box:rej:${result.withdrawal.id}`}]]}});delivered++;} catch {}
    }
    return {...result,warning:delivered?'':'Заявка сохранена, но уведомление админу не доставлено. Свяжитесь с поддержкой.'};
  }
  if (path==='/api/orders' && request.method==='POST') {
    const data=await request.json();
    const asset=String(data.asset || ''), network=String(data.network || ''), recipient=String(data.recipient || '').trim();
    const uahAmount=Number(data.uahAmount);
    if (!validRecipient(asset,network,recipient) || !validMoney(uahAmount)) throw new Error('Проверьте сумму, сеть и получателя.');
    if (data.quoteMode && !(asset==='STARS' ? ['uah','stars'].includes(data.quoteMode) : ['uah','coin'].includes(data.quoteMode))) throw new Error('Выберите единицу расчёта.');
    const rate=await rates(env,asset==='STARS'?'stars':'crypto');
    const current=await (asset==='STARS' && data.quoteMode==='stars' ? quoteStars(data.desiredStars,rate) : data.quoteMode==='coin' && asset!=='STARS' ? quoteCoins(asset,data.desiredCryptoAmount,rate) : quote(asset,uahAmount,rate));
    const amount=asset==='STARS'?current.stars:current.cryptoAmount;
    if (!(amount>0) || (asset==='STARS' && !current.available)) throw new Error('Сумма слишком мала.');
    if (current.uahAmount!==uahAmount || Number(data.expectedCryptoAmount)!==amount) throw new Error('Курс изменился. Проверьте расчёт заново.');
    const requestId=String(data.requestId || '');
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error('Повторите создание заявки.');
    const created=await sheet(env,'create',{...identity,requestId,asset,network,recipient,uahAmount,cryptoAmount:amount});
    const code=created?.order?.public_code;
    if (code) {
      const costTask=orderCostUsd(env,asset,current,amount,rate).then(costUsd=>recordOrderCost(env,{code,asset,uah:uahAmount,costUsd}));
      if (ctx?.waitUntil) ctx.waitUntil(costTask); else await costTask;
    }
    return created;
  }
  const cancel=/^\/api\/orders\/(\d{6})\/cancel$/.exec(path);
  if (cancel && request.method==='POST') return sheet(env,'cancel',{code:cancel[1],actorId:identity.user.id});
  const receipt=/^\/api\/orders\/(\d{6})\/receipt$/.exec(path);
  if (receipt && request.method==='POST') return receiveReceipt(request,env,identity,receipt[1],ctx);
  const rewardSeen=/^\/api\/orders\/(\d{6})\/reward-seen$/.exec(path);
  if (rewardSeen && request.method==='POST') return sheet(env,'reward_seen',{code:rewardSeen[1],actorId:identity.user.id});
  throw new Error('Функция пока недоступна.');
}
function orderCaption(order) {
  const who=order.username?`@${order.username}`:order.first_name || 'Клиент';
  return `Заявка #${order.public_code}\nКлиент: ${who} · ID ${order.user_id}\nТовар: ${order.crypto_amount} ${order.asset}${order.asset==='STARS'?'':` · ${order.network}`}\nСумма: ${order.uah_amount} UAH\nПолучатель: ${order.recipient}\nЧек прикреплён. Проверьте оплату перед выдачей.`;
}
function operationButtons(kind,code) {
  const rows=kind==='order'?decisionButtons(code).inline_keyboard:[[{text:'🎁 Отправить через бота',callback_data:'sg:ask:'+code}],[{text:'❌ Отменить',callback_data:'gift:no:'+code}]];
  return {inline_keyboard:[...rows,[{text:'Освободить заявку',callback_data:'release:'+(kind==='order'?'o':'g')+':'+code}]]};
}
function decisionButtons(code) {return {inline_keyboard:[[{text:'✅ Одобрить',callback_data:`ok:${code}`},{text:'❌ Отклонить',callback_data:`no:${code}`}]]};}
async function isImage(file) {
  if (!file || file.size>5*1024*1024 || file.size<16) return false;
  const b=new Uint8Array(await file.slice(0,12).arrayBuffer());
  return (b[0]===0xff&&b[1]===0xd8&&b[2]===0xff) || (b[0]===0x89&&b[1]===0x50&&b[2]===0x4e&&b[3]===0x47) || (String.fromCharCode(...b.slice(0,4))==='RIFF'&&String.fromCharCode(...b.slice(8,12))==='WEBP');
}
async function receiveReceipt(request,env,identity,code,ctx) {
  const found=(await sheet(env,'order',{code,actorId:identity.user.id})).order;
  if (found.status==='waiting_admin' && found.receipt_file_id) return {order:found,warning:''};
  if (found.status!=='pending_payment') throw new Error('Чек по этой заявке уже принят.');
  const form=await request.formData();
  const file=form.get('receipt');
  if (!(file instanceof File) || !await isImage(file)) throw new Error('Выберите фото чека до 5 МБ.');
  let first=null,firstAdmin=null;
  for (const admin of adminIds(env)) {
    try {
      const body=new FormData();body.append('chat_id',admin);body.append('photo',file,'receipt.jpg');body.append('caption',`Чек заявки #${code}. Проверяем данные…`);
      first=await bot(env,'sendPhoto',body);firstAdmin=admin;break;
    } catch { /* Try the second administrator. */ }
  }
  if (!first) throw new Error('Не удалось доставить чек администратору. Повторите позже.');
  const fileId=first.photo?.at(-1)?.file_id;
  if (!fileId) throw new Error('Telegram не вернул ID чека.');
  const result=await sheet(env,'paid',{code,actorId:identity.user.id,fileId});
  const order=result.order;
  // The first upload holds the Telegram file_id; durable cards are sent by the outbox.
  const task=Promise.all([runNotifications(env,{sheet,bot}),bot(env,'deleteMessage',{chat_id:firstAdmin,message_id:first.message_id}).catch(()=>{})]).catch(()=>{});
  if(ctx?.waitUntil) ctx.waitUntil(task);else await task;
  const warning='';
  return {order,warning};
}
// After approval the bot asks the admin what the purchase really cost; the reply is stored as the order's cost.
const costPromptKinds={STARS:{label:'Stars',question:'Укажите, сколько USDT было потрачено на покупку Stars.',example:'1.50'},GRAM:{label:'GRAM',question:'Укажите, сколько GRAM было отправлено.',example:'12.5'}};
export async function askPurchaseCost(env,order,adminId) {
  const kind=costPromptKinds[order?.asset];
  if (!kind || env.DATA_BACKEND!=='d1' || !env.DB) return;
  try {
    await ensureOrderCost(env,{code:order.public_code,asset:order.asset,uah:order.uah_amount,createdMs:Date.parse(order.created_at)});
    const amount=order.asset==='STARS'?`${order.crypto_amount} ⭐`:`${order.crypto_amount} GRAM`;
    await bot(env,'sendMessage',{chat_id:adminId,text:`Закупка ${kind.label} по заявке #${order.public_code} (${amount})\n${kind.question}\nОтветьте на это сообщение числом, например ${kind.example}.`,reply_markup:{force_reply:true,selective:true,input_field_placeholder:kind.example}});
  } catch(error) {console.warn('cost prompt not sent',String(error.message||error).slice(0,120));}
}
async function recordPurchaseCost(env,adminId,label,code,text) {
  const amount=parseCostAmount(text);
  if (amount==null) return bot(env,'sendMessage',{chat_id:adminId,text:'Нужно число, например 1.50. Ответьте на сообщение с вопросом ещё раз.'});
  const record=await getOrderCost(env,code);
  if (!record) return bot(env,'sendMessage',{chat_id:adminId,text:`Заявка #${code}: записи о закупке нет.`});
  let costUsd=amount;
  if (label==='GRAM') {
    let price=null;
    try {price=(await rates(env,'crypto',{ignorePromo:true})).prices?.GRAM?.usd_price;} catch {}
    if (!(price>0)) return bot(env,'sendMessage',{chat_id:adminId,text:'Курс GRAM сейчас недоступен. Ответьте на сообщение чуть позже.'});
    costUsd=amount*price;
  }
  await setOrderCostUsd(env,code,costUsd,{asset:label==='GRAM'?'GRAM':'STARS',qty:label==='GRAM'?amount:null});
  const rate=rateAt(await buyRateHistory(env),record.createdMs);
  const costUah=rate>0?` Себестоимость ≈ ${(Math.round(costUsd*rate*100)/100).toFixed(2)} ₴ при выручке ${record.uah} ₴.`:' Курс закупки не задан: прибыль посчитается после его установки.';
  return bot(env,'sendMessage',{chat_id:adminId,text:`✅ Заявка #${code}: закупка записана — ${label==='GRAM'?`${amount} GRAM ≈ ${costUsd.toFixed(2)} USDT`:`${amount} USDT`}.${costUah}`});
}
async function notifyDecision(env,order,approved,reason,adminId) {
  await runNotifications(env,{sheet,bot}).catch(()=>{});
}
async function finishSurpriseGift(env,adminId,code,result,input) {
  const data=await sheet(env,'gift_finish',{adminId,code,result,enforceOwner:true,actualCostUah:input.actualCostUah,reason:input.reason});
  await runNotifications(env,{sheet,bot}).catch(()=>{});
  return data;
}
async function notifyBoxWithdrawal(env,item,adminId) {
  const result=item.status==='delivered'?'отправлен':'отклонён; сумма возвращена на бонусный баланс';
  await bot(env,'sendMessage',{chat_id:item.user_id,text:`Вывод бонусов #${item.id}: ${result}. ${item.amount} ${item.asset}.`}).catch(()=>{});
  for (const admin of adminIds(env)) if (admin!==String(adminId)) await bot(env,'sendMessage',{chat_id:admin,text:`Вывод #${item.id}: ${result}. Решение администратора ${adminId}.`}).catch(()=>{});
}
async function webhook(update,env) {
  if(await starsWalletWebhook(update,env,{sheet,bot,sign:async value=>base64url(await hmac(env.BOT_TOKEN,value)),notify:()=>runNotifications(env,{sheet,bot})})) return;
  if (await broadcastWebhook(update,env,{sheet,bot})) return;
  const callback=update.callback_query;
  if (callback) {
    const admin=String(callback.from?.id || '');
    if (!adminIds(env).has(admin) || String(callback.message?.chat?.id)!==admin) return bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Нет доступа',show_alert:true});
    const operation=/^(take|release):([og]):(\d{6})$/.exec(callback.data || '');
    if(operation) {
      await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Проверяем исполнителя…'});
      const kind=operation[2]==='o'?'order':'gift',code=operation[3];
      try {
        const result=await sheet(env,operation[1]==='take'?'operator_claim':'operator_release',{adminId:admin,kind,code});
        const keyboard=result.owner?operationButtons(kind,code):{inline_keyboard:[[{text:'Взять в работу',callback_data:'take:'+operation[2]+':'+code}]]};
        await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:keyboard});
        await bot(env,'sendMessage',{chat_id:admin,text:result.owner?(kind==='gift'?'Подарок #'+code+' закреплён за вами. Нажмите «Отправить через бота», проверьте получателя и подтвердите. Вручную этот подарок не отправляйте.':'Заявка #'+code+' закреплена за вами. Сначала выполните перевод, затем подтвердите выдачу.'):'Заявка #'+code+' освобождена. Не отправляйте перевод после освобождения заявки.'});
      } catch(error) {await bot(env,'sendMessage',{chat_id:admin,text:error.message});}
      return;
    }
    const giftMatch=/^gift:(no):(\d{6})$/.exec(callback.data || '');
    if(giftMatch) {
      try {await sheet(env,'operator_check',{adminId:admin,kind:'gift',code:giftMatch[2]});}
      catch(error) {if(error.message.includes('Взять в работу')) await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[[{text:'Взять в работу',callback_data:'take:'+(giftMatch?'g':'o')+':'+(giftMatch?.[2] || match[2])}]]}}).catch(()=>{});return bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:error.message,show_alert:true});}
      await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Ответьте на сообщение бота'});
      return bot(env,'sendMessage',{chat_id:admin,text:`Отмена подарка #${giftMatch[2]} · карточка ${callback.message.message_id}.\nУкажите причину отмены. Резерв будет возвращён клиенту.`,reply_markup:{force_reply:true,selective:true}});
    }
    const boxMatch=/^box:(del|rej):(\d{6})$/.exec(callback.data || '');
    if (boxMatch) {
      await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Обрабатываю'});
      try {
        const result=await sheet(env,'case_finish_withdrawal',{adminId:admin,id:boxMatch[2],result:boxMatch[1]==='del'?'delivered':'rejected'});
        await notifyBoxWithdrawal(env,result.withdrawal,admin);
        await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
      } catch(error) {await bot(env,'sendMessage',{chat_id:admin,text:`Вывод #${boxMatch[2]}: ${error.message}`}).catch(()=>{});}
      return;
    }
    const match=/^(ok|no):(\d{6})$/.exec(callback.data || '');
    if (!match) return bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Кнопка устарела'});
    try {await sheet(env,'operator_check',{adminId:admin,kind:'order',code:match[2]});}
    catch(error) {if(error.message.includes('Взять в работу')) await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[[{text:'Взять в работу',callback_data:'take:'+(giftMatch?'g':'o')+':'+(giftMatch?.[2] || match[2])}]]}}).catch(()=>{});return bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:error.message,show_alert:true});}
    await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:match[1]==='ok'?'Обрабатываю':'Напишите причину отказа'});
    if (match[1]==='no') return bot(env,'sendMessage',{chat_id:admin,text:`Причина отказа по заявке #${match[2]} · карточка ${callback.message.message_id}. Ответьте на это сообщение.`,reply_markup:{force_reply:true,selective:true}});
    try {
      const result=await sheet(env,'decision',{code:match[2],adminId:admin,approved:true,enforceOwner:true});
      await notifyDecision(env,result.order,true,'',admin);
      await askPurchaseCost(env,result.order,admin);
      if (callback.message?.photo) await bot(env,'editMessageCaption',{chat_id:admin,message_id:callback.message.message_id,caption:`${orderCaption(result.order)}\n\n✅ Одобрено`,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
      else await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
    } catch(error) {
      if (error.message==='order already processed') await bot(env,'editMessageReplyMarkup',{chat_id:admin,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
      await bot(env,'sendMessage',{chat_id:admin,text:`Заявка #${match[2]}: ${error.message}`});
    }
    return;
  }
  const message=update.message;
  if (!message?.from || String(message.chat?.id)!==String(message.from.id)) return;
  const userId=String(message.from.id),text=String(message.text || '').trim();
  const giftReply=/^(Стоимость|Отмена) подарка #(\d{6}) · карточка (\d+)/.exec(message.reply_to_message?.text || '');
  if(giftReply && adminIds(env).has(userId)) {
    try {
      const delivered=giftReply[1]==='Стоимость';
      const result=await finishSurpriseGift(env,userId,giftReply[2],delivered?'delivered':'rejected',delivered?{actualCostUah:text}:{reason:text});
      await bot(env,'editMessageReplyMarkup',{chat_id:userId,message_id:Number(giftReply[3]),reply_markup:{inline_keyboard:[]}}).catch(()=>{});
      return bot(env,'sendMessage',{chat_id:userId,text:`Подарок #${giftReply[2]} ${result.already?'уже обработан':delivered?'отмечен отправленным':'отменён'}.`});
    } catch(error) {return bot(env,'sendMessage',{chat_id:userId,text:error.message});}
  }
  const purchaseReply=/^Закупка (Stars|GRAM) по заявке #(\d{6})/.exec(message.reply_to_message?.text || '');
  if(purchaseReply && adminIds(env).has(userId)) {
    try {return await recordPurchaseCost(env,userId,purchaseReply[1],purchaseReply[2],text);}
    catch(error) {return bot(env,'sendMessage',{chat_id:userId,text:`Заявка #${purchaseReply[2]}: ${error.message}`});}
  }
  const costReply=/^Расходы по заявке #(\d{6})/.exec(message.reply_to_message?.text || '');
  const costCommand=/^\/cost(?:@\w+)?\s+(\d{6})\s+(\S+)\s+(\S+)\s*$/.exec(text);
  if(adminIds(env).has(userId) && (costReply || costCommand || /^\/cost(?:\s|$)/.test(text))) {
    return bot(env,'sendMessage',{chat_id:userId,text:'Кешбэк в гривнах отключён. Расходы вводить не нужно: за выполненные покупки начисляется 2% в REX.'});
  }
  const reasonCode=/^Причина отказа по заявке #(\d{6})/.exec(message.reply_to_message?.text || '')?.[1];
  const reasonCard=/карточка (\d+)/.exec(message.reply_to_message?.text || '')?.[1];
  if (reasonCode && adminIds(env).has(userId)) {
    if (text.length<3) return bot(env,'sendMessage',{chat_id:userId,text:'Укажите конкретную причину отказа текстом.'});
    try {
      const result=await sheet(env,'decision',{code:reasonCode,adminId:userId,approved:false,reason:text,enforceOwner:true});
      await notifyDecision(env,result.order,false,text,userId);
      if (reasonCard) await bot(env,'editMessageCaption',{chat_id:userId,message_id:Number(reasonCard),caption:`${orderCaption(result.order)}\n\n❌ Отклонено: ${text.slice(0,200)}`,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
      return bot(env,'sendMessage',{chat_id:userId,text:`❌ Заявка #${reasonCode} отклонена. Причина отправлена клиенту.`});
    } catch(error) {return bot(env,'sendMessage',{chat_id:userId,text:`Заявка #${reasonCode}: ${error.message}`});}
  }
  if (text.startsWith('/start')) {
    const startParam=text.split(/\s+/,2)[1] || '';
    await sheet(env,'bootstrap',{user:message.from,startParam});
    const firstName=String(message.from.first_name || '').trim().slice(0,50);
    const greeting=firstName?`Привет, ${firstName}!`:'Добро пожаловать!';
    return bot(env,'sendMessage',{chat_id:userId,text:`✨ ${greeting}\n\nTinerEX — приложение для покупки Telegram Stars и криптовалюты за гривны.\n\nВыберите товар, укажите сумму и получателя, а статус заявки отслеживайте в кабинете.\n\nНажмите кнопку ниже, чтобы открыть приложение.`,reply_markup:{inline_keyboard:[[{text:'🚀 Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}],[{text:'💬 Поддержка',url:`https://t.me/${env.SUPPORT_USERNAME || 'TinerexSupportBot'}`}]]}});
  }
  if (adminIds(env).has(userId) && /^\/setrate(?:\s|$)/.test(text)) {
    const rate=Number(text.split(/\s+/,2)[1]?.replace(',','.'));
    if (!Number.isFinite(rate) || rate<1 || rate>1000) return bot(env,'sendMessage',{chat_id:userId,text:'Формат: /setrate 60'});
    const result=await sheet(env,'admin_setting',{adminId:userId,key:'USD_UAH_RATE',value:String(rate)});
    return bot(env,'sendMessage',{chat_id:userId,text:`Курс сохранён: ${result.value} UAH за 1 USDT.`});
  }
  if (adminIds(env).has(userId) && /^\/setcard(?:\s|$)/.test(text)) {
    const card=text.replace(/^\/setcard\s*/, '').replace(/\s/g,'');
    if (!/^\d{16,19}$/.test(card)) return bot(env,'sendMessage',{chat_id:userId,text:'Формат: /setcard 1234567890123456 (16–19 цифр).'});
    const result=await sheet(env,'admin_setting',{adminId:userId,key:'MY_BANK_CARD',value:card});
    return bot(env,'sendMessage',{chat_id:userId,text:`Карта для новых заявок сохранена: •••• ${result.value.slice(-4)}.`});
  }
  if (text==='/help') return bot(env,'sendMessage',{chat_id:userId,text:`Поддержка: https://t.me/${env.SUPPORT_USERNAME || 'TinerexSupportBot'}`});
}

export default {
  async scheduled(event,env,ctx) {
    ctx.waitUntil(runCourtesyGift(env,bot).catch(error=>console.warn('Courtesy gift requires review',String(error.message||error).slice(0,180))));
    ctx.waitUntil(runD1Reports(env,appsScript).catch(error=>console.warn('D1 report delivery pending; will retry',String(error.message||error).slice(0,240))));
    ctx.waitUntil(Promise.allSettled([runBroadcast(env,sheet),runCaseReminders(env,sheet),runNotifications(env,{sheet,bot}),runAutomaticGifts(env,{sheet,bot})]).then(results=>{
      results.forEach((result,index)=>{ if(result.status==='rejected') console.warn(['broadcast scheduler failed','case reminder scheduler failed','notification scheduler failed','automatic gifts scheduler failed'][index]); });
    }));
  },
  async fetch(request,env,ctx) {
    const url=new URL(request.url),headers=cors(request.headers.get('Origin'),env);
    if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
    try {
      requireConfig(env);
      if(url.pathname==='/release' && request.method==='GET') { const backend=await sheet(env,'release_info',{});return json({worker:RELEASE,appsScript:backend.release,compatible:backend.release===RELEASE,maintenance:await maintenanceEnabled(env),starsPayments:STARS_PAYMENTS_RELEASE,starsBackend:backend.starsPayments}); }
      if (url.pathname==='/telegram/setup') {
        if (request.method!=='POST' || !equalHex(request.headers.get('X-Tinerex-Setup-Secret'),env.TELEGRAM_WEBHOOK_SECRET)) return bad('forbidden',403);
        const me=await bot(env,'getMe',{});
        if (String(me.username || '').toLowerCase()!==String(env.BOT_USERNAME || '').toLowerCase()) return bad('Токен принадлежит другому боту.',409);
        const input=await request.json();
        if (input.profile===true) {
          const avatarUrl=new URL('assets/bot-avatar.jpg',env.FRONTEND_URL);
          avatarUrl.searchParams.set('v','wordmark-20261202');
          const avatarResponse=await fetch(avatarUrl,{signal:AbortSignal.timeout(15000)});
          if (!avatarResponse.ok) throw new Error('Аватар не опубликован на сайте.');
          const avatarBytes=await avatarResponse.arrayBuffer();
          if (avatarBytes.byteLength<1000 || avatarBytes.byteLength>1024*1024) throw new Error('Неверный размер аватара.');
          await bot(env,'setMyName',{name:'TinerEX'});
          await bot(env,'setMyShortDescription',{short_description:'TinerEX — Stars и криптовалюта за гривны в Telegram Mini App.'});
          await bot(env,'setMyDescription',{description:`TinerEX — приложение для покупки Telegram Stars и криптовалюты за гривны.\n\nВыберите товар, укажите сумму и получателя, затем оформите заявку. Статус заказа доступен в кабинете.\n\nПоддержка: @${env.SUPPORT_USERNAME || 'TinerexSupportBot'}`});
          await bot(env,'setChatMenuButton',{menu_button:{type:'web_app',text:'Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}});
          await bot(env,'setMyCommands',{commands:[{command:'start',description:'Открыть TinerEX'},{command:'help',description:'Связаться с поддержкой'}]});
          const form=new FormData();
          form.append('photo',JSON.stringify({type:'static',photo:'attach://avatar'}));
          form.append('avatar',new File([avatarBytes],'tinerex-avatar.jpg',{type:'image/jpeg'}));
          await bot(env,'setMyProfilePhoto',form);
          return json({ok:true,botUsername:me.username,profileUpdated:true});
        }
        if (input.activate===true) {
          const webhook=await bot(env,'setWebhook',{url:new URL('/telegram/webhook',request.url).href,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:['message','callback_query','pre_checkout_query'],drop_pending_updates:false});
          return json({ok:Boolean(webhook),botUsername:me.username,webhookEnabled:true});
        }
        return json({ok:true,botUsername:me.username,webhookEnabled:false});
      }
      if (url.pathname==='/telegram/webhook') {
        if (request.method!=='POST' || request.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.TELEGRAM_WEBHOOK_SECRET) return bad('forbidden',403);
        await webhook(await request.json(),env);
        return json({ok:true});
      }
      if (url.pathname==='/market/health' && request.method==='GET') {
        return json({prices:await marketPrices(),errors:marketCache.errors,checked_at:Date.now()});
      }
      if (url.pathname.startsWith('/api/referral/avatar/')) {
        try { return await referralAvatar(request,env,url); }
        catch(error) {
          console.warn('referral avatar unavailable',String(error.message || error).slice(0,120));
          return new Response(null,{status:502,headers:{'Cache-Control':'no-store'}});
        }
      }
      if (request.headers.get('Origin')!==env.FRONTEND_ORIGIN) return bad('forbidden',403,headers);
      const result=await webApi(request,env,url.pathname,ctx);
      return json({...result,release:RELEASE},200,headers);
    } catch(error) {
      const message=String(error.message || 'Ошибка сервера');
      if(error.code==='MAINTENANCE')return json({error:message,code:'MAINTENANCE',maintenance:true,release:RELEASE},503,headers);
      const status=error.status===503?503:/подпись|Авторизация|Откройте приложение|Профиль Telegram/.test(message)?401:/Нет доступа/.test(message)?403:/Google Таблица|Telegram |Сервер ещё|Курс этого актива/.test(message)?503:400;
      if (url.pathname==='/api/bootstrap') console.warn('bootstrap failed',status,message.slice(0,160));
      return bad(message,status,headers);
    }
  }
};

