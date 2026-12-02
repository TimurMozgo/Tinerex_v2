/**
 * @OnlyCurrentDoc
 */
// TinerEX: publish this bound script as a Web App that runs as the owner.
// In Project Settings > Script properties set TINEREX_SECRET to the server secret.
const HEADERS = ['Номер заявки','Telegram ID','Username','Имя','Товар','Сеть','Сумма UAH','Количество','Получатель','Статус','Чек прикреплён','Создана UTC','Обновлена UTC','Кешбэк Tinerex','Реферер ID'];

function reply_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function validSignature_(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof payload.signature !== 'string' || !Number.isSafeInteger(payload.issuedAt) || Math.abs(Date.now()-payload.issuedAt)>300000) return false;
  const signed = JSON.stringify({issuedAt:payload.issuedAt,rows:payload.rows}).replace(/[\u007f-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4,'0'));
  const expected = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(signed,secret)).replace(/=+$/,'');
  let difference = payload.signature.length ^ expected.length;
  for (let i = 0; i < Math.max(payload.signature.length, expected.length); i++) difference |= (payload.signature.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return difference === 0;
}

function safeCell_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  const text = String(value == null ? '' : value).slice(0, 500);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    if (typeof payload.signed === 'string') return handlePagesRequest_(payload);
    const secret = PropertiesService.getScriptProperties().getProperty('TINEREX_SECRET');
    if (!validSignature_(payload, secret)) return reply_({ok:false,error:'unauthorized'});
    if (!Array.isArray(payload.rows) || payload.rows.length > 2000) return reply_({ok:false,error:'invalid rows'});
    const rows = payload.rows.map(row => {
      if (!Array.isArray(row) || row.length !== HEADERS.length || !/^\d{6}$/.test(String(row[0])) || !/^\d{1,20}$/.test(String(row[1]))) throw new Error('invalid row');
      return row.map(safeCell_);
    });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
      if (!sheet) throw new Error('sheet missing');
      if (sheet.getLastRow() === 0) sheet.getRange(1,1,1,HEADERS.length).setValues([HEADERS]);
      sheet.getRange('A:B').setNumberFormat('@');
      sheet.getRange('L:M').setNumberFormat('@');
      const last = sheet.getLastRow();
      const codes = last > 1 ? sheet.getRange(2,1,last-1,1).getDisplayValues().flat() : [];
      const byCode = new Map(codes.map((code,index) => [String(code),index+2]));
      let added = 0, updated = 0;
      for (const row of rows) {
        const code = String(row[0]);
        const position = byCode.get(code);
        if (position) {
          const previous = sheet.getRange(position,1,1,HEADERS.length).getValues()[0];
          const oldTime = String(previous[12] || '');
          const newTime = String(row[12] || '');
          const terminal = value => value === 'completed' || value === 'rejected';
          if (oldTime > newTime || (oldTime === newTime && terminal(previous[9]) && !terminal(row[9]))) continue;
          sheet.getRange(position,1,1,HEADERS.length).setValues([row]); updated++;
        }
        else { const next = sheet.getLastRow()+1; sheet.getRange(next,1,1,HEADERS.length).setValues([row]); byCode.set(code,next); added++; }
      }
      SpreadsheetApp.flush();
      return reply_({ok:true,added,updated});
    } finally { lock.releaseLock(); }
  } catch (error) {
    console.error(error);
    return reply_({ok:false,error:'sync failed'});
  }
}

// Bound to the existing TinerEX spreadsheet. Code.gs keeps the legacy sync working.
const PAGES_USERS = ['Telegram ID','Username','Имя','Реферер ID','Создан UTC','Баланс Tinerex (десятые)','Реферальное открытие начислено','Бонусные открытия'];
const PAGES_ORDERS = ['Код','Request ID','Telegram ID','Username','Имя','Товар','Сеть','Сумма UAH','Количество','Получатель','Карта','Статус','Telegram file_id чека','Причина отказа','Создан UTC','Обновлен UTC','Кешбэк Tinerex (десятые)','Кешбэк начислен','Награда показана'];
const PAGES_EVENTS = ['Время UTC','Код','Действие','Telegram ID','Описание'];
const PAGES_ADMINS = ['6088315974','1246079025'];

function pagesVerify_(request) {
  const secret = PropertiesService.getScriptProperties().getProperty('TINEREX_SECRET');
  if (!secret || secret.length < 32 || typeof request.signed !== 'string' || request.signed.length > 30000 || typeof request.signature !== 'string') throw new Error('unauthorized');
  const expected = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(request.signed,secret)).replace(/=+$/,'');
  let difference = expected.length ^ request.signature.length;
  for (let i=0;i<Math.max(expected.length,request.signature.length);i++) difference |= (expected.charCodeAt(i)||0) ^ (request.signature.charCodeAt(i)||0);
  if (difference !== 0) throw new Error('unauthorized');
  const signed = JSON.parse(request.signed);
  if (!Number.isSafeInteger(signed.issuedAt) || Math.abs(Date.now()-signed.issuedAt)>300000 || typeof signed.action !== 'string' || !signed.payload || typeof signed.payload !== 'object') throw new Error('unauthorized');
  return signed;
}

function pagesSheet_(name, headers) {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    sheet.getRange(1,1,sheet.getMaxRows(),Math.min(3,headers.length)).setNumberFormat('@');
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (name==='TinerEX Пользователи' || name==='TinerEX Заявки') {
    sheet.getRange(1,1,1,headers.length).setValues([headers]);
  }
  return sheet;
}

function pagesRows_(sheet, width) {
  const last = sheet.getLastRow();
  return last > 1 ? sheet.getRange(2,1,last-1,width).getValues() : [];
}

function pagesSettings_() {
  const sheet = pagesSheet_('TinerEX Настройки',['Параметр','Значение']);
  const rows = pagesRows_(sheet,2);
  const defaults = [['USD_UAH_RATE','60'],['MY_BANK_CARD',''],['CASHBACK_PERCENT','2']];
  for (const [key,value] of defaults) if (!rows.some(row=>row[0]===key)) sheet.appendRow([key,value]);
  return Object.fromEntries(pagesRows_(sheet,2).map(row=>[row[0],row[1]]));
}

function pagesUser_(raw, startParam) {
  const id = String(raw && raw.id || '');
  if (!/^\d{1,20}$/.test(id)) throw new Error('invalid user');
  const username = String(raw.username || '').replace(/^@/,'').slice(0,32);
  const firstName = String(raw.first_name || '').slice(0,80);
  const sheet = pagesSheet_('TinerEX Пользователи',PAGES_USERS);
  const rows = pagesRows_(sheet,PAGES_USERS.length);
  const index = rows.findIndex(row=>row[0]===id);
  const referrer = /^ref_(\d{1,20})$/.exec(String(startParam || ''))?.[1] || '';
  if (index < 0) {
    sheet.appendRow([id,safeCell_(username),safeCell_(firstName),referrer && referrer!==id ? referrer : '',new Date().toISOString(),0,0,0]);
    return {tg_id:id,username,first_name:firstName,referrer_id:referrer && referrer!==id ? referrer : '',florcoin_balance_tenths:0,bonus_opens:0};
  }
  const row = rows[index];
  const savedRef = row[3] || (referrer && referrer!==id ? referrer : '');
  if (row[1]!==username || row[2]!==firstName || row[3]!==savedRef) sheet.getRange(index+2,2,1,3).setValues([[safeCell_(username),safeCell_(firstName),savedRef]]);
  return {tg_id:id,username,first_name:firstName,referrer_id:savedRef,florcoin_balance_tenths:Number(row[5]) || 0,bonus_opens:Number(row[7]) || 0};
}

function pagesOrder_(row) {
  return {id:row[0],public_code:row[0],request_id:row[1],user_id:row[2],username:row[3],first_name:row[4],asset:row[5],network:row[6],uah_amount:Number(row[7]),crypto_amount:Number(row[8]),recipient:row[9],card_number:row[10],status:row[11],receipt_file_id:row[12],rejection_reason:row[13],created_at:row[14],updated_at:row[15],cashback_florcoin_tenths:Number(row[16]) || 0,cashback_rewarded:Number(row[17]) || 0,cashback_revealed:Number(row[18]) || 0};
}

function pagesOrderSheet_() { return pagesSheet_('TinerEX Заявки',PAGES_ORDERS); }
function pagesFindOrder_(code) {
  const sheet = pagesOrderSheet_();
  const rows = pagesRows_(sheet,PAGES_ORDERS.length);
  const index = rows.findIndex(row=>row[0]===String(code));
  return index < 0 ? null : {sheet,rowNumber:index+2,order:pagesOrder_(rows[index])};
}
function pagesEvent_(code,action,actor,description) {
  pagesSheet_('TinerEX События',PAGES_EVENTS).appendRow([new Date().toISOString(),String(code),action,String(actor),safeCell_(description || '')]);
}
function pagesLock_(callback) {
  const lock=LockService.getScriptLock();
  lock.waitLock(20000);
  try { return callback(); } finally { lock.releaseLock(); }
}
function pagesPublicOrder_(order) {
  const {receipt_file_id,request_id,user_id,...publicOrder}=order;
  return publicOrder;
}

function pagesAction_(action,p) {
  if (action==='admin_setting') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    if (!['USD_UAH_RATE','MY_BANK_CARD','CASHBACK_PERCENT'].includes(p.key)) throw new Error('invalid setting');
    const value=String(p.value || '').trim();
    if (p.key==='USD_UAH_RATE' && (!(Number(value)>=1) || Number(value)>1000)) throw new Error('invalid rate');
    if (p.key==='MY_BANK_CARD' && !/^\d{16,19}$/.test(value)) throw new Error('invalid card');
    if (p.key==='CASHBACK_PERCENT' && (!Number.isFinite(Number(value)) || Number(value)<0 || Number(value)>=50)) throw new Error('invalid cashback');
    pagesSettings_();
    const sheet=pagesSheet_('TinerEX Настройки',['Параметр','Значение']);
    const index=pagesRows_(sheet,2).findIndex(row=>row[0]===p.key);
    sheet.getRange(index+2,2).setValue(value);
    pagesEvent_('',`setting_${p.key}`,p.adminId,p.key==='MY_BANK_CARD'?`•••• ${value.slice(-4)}`:value);
    return {value};
  });
  if (action==='settings') {
    const settings=pagesSettings_();
    return {usdUahRate:Number(settings.USD_UAH_RATE),card:settings.MY_BANK_CARD || '',cashbackPercent:Number(settings.CASHBACK_PERCENT || 0)};
  }
  if (action==='bootstrap') {
    const user=pagesLock_(()=>pagesUser_(p.user,p.startParam));
    const all=pagesRows_(pagesOrderSheet_(),PAGES_ORDERS.length).map(pagesOrder_);
    const invited=pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length).filter(row=>row[3]===user.tg_id).length;
    const orders=all.filter(order=>order.user_id===user.tg_id).reverse().slice(0,50);
    return {user,invited,orders:orders.map(pagesPublicOrder_),rewardPending:orders.filter(order=>order.status==='completed' && order.cashback_rewarded && !order.cashback_revealed && order.cashback_florcoin_tenths>0).map(order=>({id:order.id,public_code:order.public_code,cashback_florcoin_tenths:order.cashback_florcoin_tenths}))};
  }
  if (action==='order') {
    const found=pagesFindOrder_(p.code);
    if (!found || (!PAGES_ADMINS.includes(String(p.actorId)) && found.order.user_id!==String(p.actorId))) throw new Error('order not found');
    return {order:found.order};
  }
  if (action==='create') return pagesLock_(()=>{
    const user=pagesUser_(p.user,p.startParam);
    const requestId=String(p.requestId || '');
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error('invalid request');
    const sheet=pagesOrderSheet_();
    const existing=pagesRows_(sheet,PAGES_ORDERS.length).map(pagesOrder_).find(order=>order.request_id===requestId && order.user_id===user.tg_id);
    if (existing) return {order:pagesPublicOrder_(existing)};
    const settings=pagesSettings_();
    if (!/^\d{16,19}$/.test(String(settings.MY_BANK_CARD || '').replace(/\s/g,''))) throw new Error('bank card not set');
    const codes=new Set(pagesRows_(sheet,1).map(row=>row[0]));
    let code;
    do {code=String(Math.floor(100000+Math.random()*900000));} while(codes.has(code));
    const now=new Date().toISOString();
    const cashback=Math.round(Math.round(Number(p.uahAmount)*100)*Number(settings.CASHBACK_PERCENT || 0)/100);
    const row=[code,requestId,user.tg_id,safeCell_(user.username),safeCell_(user.first_name),p.asset,p.network,Number(p.uahAmount),Number(p.cryptoAmount),safeCell_(p.recipient),String(settings.MY_BANK_CARD),'pending_payment','','',now,now,cashback,0,0];
    sheet.appendRow(row);
    pagesEvent_(code,'created',user.tg_id,`${p.asset} ${p.uahAmount} UAH`);
    return {order:pagesPublicOrder_(pagesOrder_(row.map(String)))};
  });
  if (action==='paid') return pagesLock_(()=>{
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.user_id!==String(p.actorId)) throw new Error('order not found');
    if (found.order.status==='waiting_admin') return {order:found.order,already:true};
    if (found.order.status!=='pending_payment' || !String(p.fileId || '')) throw new Error('order not payable');
    const now=new Date().toISOString();
    found.sheet.getRange(found.rowNumber,12,1,5).setValues([['waiting_admin',String(p.fileId),'',found.order.created_at,now]]);
    pagesEvent_(p.code,'receipt_uploaded',p.actorId,'Чек отправлен в Telegram');
    return {order:{...found.order,status:'waiting_admin',receipt_file_id:String(p.fileId),updated_at:now}};
  });
  if (action==='decision') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.status!=='waiting_admin') throw new Error('order already processed');
    const approved=p.approved===true;
    const reason=approved?'':String(p.reason || '').trim().slice(0,500);
    if (!approved && reason.length<3) throw new Error('reason required');
    const now=new Date().toISOString();
    if (approved && !found.order.cashback_rewarded) {
      const users=pagesSheet_('TinerEX Пользователи',PAGES_USERS);
      const rows=pagesRows_(users,PAGES_USERS.length);
      const buyerIndex=rows.findIndex(row=>String(row[0])===String(found.order.user_id));
      if (buyerIndex<0) throw new Error('buyer missing');
      const cashback=found.order.cashback_florcoin_tenths;
      users.getRange(buyerIndex+2,6,1,1).setValues([[Number(rows[buyerIndex][5] || 0)+cashback]]);
      found.sheet.getRange(found.rowNumber,18,1,1).setValues([[1]]);
      const referrer=String(rows[buyerIndex][3] || '');
      if (referrer && !Number(rows[buyerIndex][6])) {
        const referrerIndex=rows.findIndex(row=>String(row[0])===referrer);
        if (referrerIndex>=0) {
          users.getRange(referrerIndex+2,8,1,1).setValues([[Number(rows[referrerIndex][7] || 0)+1]]);
          users.getRange(buyerIndex+2,7,1,1).setValues([[1]]);
        }
      }
    }
    found.sheet.getRange(found.rowNumber,12,1,5).setValues([[approved?'completed':'rejected',found.order.receipt_file_id,safeCell_(reason),found.order.created_at,now]]);
    pagesEvent_(p.code,approved?'completed':'rejected',p.adminId,reason);
    return {order:{...found.order,status:approved?'completed':'rejected',rejection_reason:reason,updated_at:now,cashback_rewarded:approved?1:0}};
  });
  if (action==='reward_seen') return pagesLock_(()=>{
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.user_id!==String(p.actorId) || found.order.status!=='completed') throw new Error('order not found');
    if (!found.order.cashback_revealed) found.sheet.getRange(found.rowNumber,19,1,1).setValues([[1]]);
    return {ok:true};
  });
  throw new Error('unknown action');
}

function handlePagesRequest_(request) {
  try {
    const signed=pagesVerify_(request);
    return reply_({ok:true,data:pagesAction_(signed.action,signed.payload)});
  } catch(error) {
    console.error(error);
    return reply_({ok:false,error:String(error.message || 'failed').slice(0,100)});
  }
}
