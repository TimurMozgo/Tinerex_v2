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

// Install this entire file as Code.gs in the existing TinerEX spreadsheet.
const PAGES_USERS = ['Telegram ID','Username','Имя','Реферер ID','Создан UTC','Баланс Tinerex','Реферальное открытие начислено','Бонусные открытия','Аватар URL','Реферальная награда Tinerex (десятые)','Учтено реферальных (служебное)','Учтено расходов (служебное)','Кешбэк клиента за покупки, грн','Учтено подарочных начислений, коп. (служебное)','Учтено подарочных расходов, коп. (служебное)'];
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
  } else if (name==='TinerEX Пользователи' || name==='TinerEX Заявки' || name==='TinerEX Открытия бокса') {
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
  const defaults = [['USD_UAH_RATE','60'],['MY_BANK_CARD',''],['CASHBACK_PERCENT','2'],['ASSET_USD_DOGS','0.00002538'],['ASSET_USD_GRAM','0.897'],['ASSET_USD_TRUMP','0.873'],['ASSET_USD_DASH','33.12']];
  const saved=Object.fromEntries(rows.map(row=>[row[0],row[1]]));
  for (const [key,value] of defaults) if (!(key in saved)) {sheet.appendRow([key,value]);saved[key]=value;}
  return saved;
}

function pagesUser_(raw, startParam) {
  const id = String(raw && raw.id || '');
  if (!/^\d{1,20}$/.test(id)) throw new Error('invalid user');
  const username = String(raw.username || '').replace(/^@/,'').slice(0,32);
  const firstName = String(raw.first_name || '').slice(0,80);
  const photoUrl = /^https:\/\//i.test(String(raw.photo_url || '')) ? String(raw.photo_url).slice(0,2048) : '';
  const sheet = pagesSheet_('TinerEX Пользователи',PAGES_USERS);
  const rows = pagesRows_(sheet,PAGES_USERS.length);
  const index = rows.findIndex(row=>String(row[0])===id);
  const referrer = /^ref_(\d{1,20})$/.exec(String(startParam || ''))?.[1] || '';
  if (index < 0) {
    const inviter=referrer && referrer!==id ? rows.findIndex(row=>String(row[0])===referrer) : -1;
    sheet.appendRow([id,safeCell_(username),safeCell_(firstName),inviter>=0 ? referrer : '',new Date().toISOString(),0,0,0,safeCell_(photoUrl),inviter>=0 ? 100 : 0]);

    return {tg_id:id,username,first_name:firstName,referrer_id:inviter>=0 ? referrer : '',florcoin_balance_tenths:0,bonus_opens:0};
  }
  const row = rows[index];
  const savedRef = String(row[3] || '');
  if (row[1]!==username || row[2]!==firstName || row[3]!==savedRef || (photoUrl && row[8]!==photoUrl)) {
    sheet.getRange(index+2,2,1,3).setValues([[safeCell_(username),safeCell_(firstName),savedRef]]);
    if (photoUrl && row[8]!==photoUrl) sheet.getRange(index+2,9,1,1).setValues([[safeCell_(photoUrl)]]);
  }
  return {tg_id:id,username,first_name:firstName,referrer_id:savedRef,florcoin_balance_tenths:pagesBalance_(id),bonus_opens:Number(row[7]) || 0};
}

function pagesBalance_(id) {
  const sheet=pagesSheet_('TinerEX Пользователи',PAGES_USERS),rows=pagesRows_(sheet,PAGES_USERS.length);
  const index=rows.findIndex(row=>String(row[0])===String(id));
  if(index<0) throw new Error('user missing');
  const row=rows[index],referrals=pagesReferralTotal_(id,rows);
  const spent=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length).filter(r=>String(r[1])===String(id)&&r[6]==='tinerex').reduce((sum,r)=>sum+Number(r[7]||0),0);
  const initialized=row[10]!=='' && row[10]!=null;
  let available=Math.round(Number(row[5]||0)*10)+referrals-(initialized?Number(row[10]):0)-(initialized?spent-Number(row[11]):0);
  if(!Number.isSafeInteger(available)) throw new Error('Проверьте баланс Tinerex в столбце F.');
  available=Math.max(0,available);
  if(!initialized || Number(row[5])!==available/10 || Number(row[10])!==referrals || Number(row[11])!==spent) {
    sheet.getRange(index+2,6).setValue(available/10);
    sheet.getRange(index+2,11,1,2).setValues([[referrals,spent]]);
  }
  return available;
}
function pagesReferralTotal_(id,rows) {
  rows=rows || pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length);
  return rows.filter(row=>String(row[3])===String(id)).reduce((sum,row)=>sum+(Number(row[9])||0),0);
}
function pagesOrder_(row) {
  return {id:String(row[0]),public_code:String(row[0]),request_id:String(row[1]),user_id:String(row[2]),username:row[3],first_name:row[4],asset:row[5],network:row[6],uah_amount:Number(row[7]),crypto_amount:Number(row[8]),recipient:row[9],card_number:row[10],status:row[11],receipt_file_id:row[12],rejection_reason:row[13],created_at:row[14],updated_at:row[15],cashback_florcoin_tenths:Number(row[16]) || 0,cashback_rewarded:Number(row[17]) || 0,cashback_revealed:Number(row[18]) || 0};
}

function pagesOrderSheet_() { return pagesSheet_('TinerEX Заявки',PAGES_ORDERS); }
function pagesDraftSheet_() {
  pagesOrderSheet_();
  const sheet=pagesSheet_('TinerEX Черновики',PAGES_ORDERS);
  if(!sheet.isSheetHidden()) sheet.hideSheet();
  return sheet;
}
function pagesAllOrderRows_() {
  const rows=new Map();
  for(const sheet of [pagesOrderSheet_(),pagesDraftSheet_()]) {
    for(const row of pagesRows_(sheet,PAGES_ORDERS.length)) if(row[0] && !rows.has(String(row[0]))) rows.set(String(row[0]),row);
  }
  return [...rows.values()].sort((a,b)=>Date.parse(String(a[14]))-Date.parse(String(b[14])));
}
function pagesFindOrder_(code) {
  for(const [sheet,draft] of [[pagesOrderSheet_(),false],[pagesDraftSheet_(),true]]) {
    const rows=pagesRows_(sheet,PAGES_ORDERS.length),index=rows.findIndex(row=>String(row[0])===String(code));
    if(index>=0) return {sheet,draft,rowNumber:index+2,order:pagesOrder_(rows[index])};
  }
  return null;
}
function pagesArchiveUnpaid_() {
  const source=pagesOrderSheet_(),target=pagesDraftSheet_();
  const archived=new Set(pagesRows_(target,1).map(row=>String(row[0])));
  const rows=pagesRows_(source,PAGES_ORDERS.length);
  let moved=0;
  for(let index=rows.length-1;index>=0;index--) {
    const row=rows[index];
    if(row[11]!=='pending_payment' || row[12]) continue;
    if(!archived.has(String(row[0]))) {target.appendRow(row);archived.add(String(row[0]));SpreadsheetApp.flush();}
    source.deleteRow(index+2);moved++;
  }
  return {moved};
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

const GIFT_LEDGER = ['Код заявки','Telegram ID','Закупка коп.','Комиссии коп.','Заработок коп.','На подарки коп.','Создано UTC','Администратор'];
function giftMoney_(value) {
  const raw=String(value==null?'':value).trim().replace(',','.');
  if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(raw)) throw new Error('Укажите закупку и комиссию в UAH, до двух знаков после запятой.');
  const cents=Math.round(Number(raw)*100);
  if(!Number.isSafeInteger(cents) || cents>1000000000) throw new Error('Слишком большая сумма расходов.');
  return cents;
}
function giftWallet_(id,rows) {
  rows=rows || pagesRows_(pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),GIFT_LEDGER.length);
  const own=rows.filter(row=>String(row[1])===String(id));
  const balance=giftBalance_(id,rows);
  return {balance_kopecks:balance,history:own.slice(-20).reverse().map(row=>({order_code:String(row[0]),amount_kopecks:Number(row[5])||0,created_at:row[6] instanceof Date?row[6].toISOString():String(row[6]||'')}))};
}
const SURPRISE_GIFTS={heart:'Сердце',bear:'Медведь',cake:'Торт',rocket:'Ракета',champagne:'Шампанское',ring:'Кольцо',diamond:'Бриллиант'};
function giftBalance_(id,fundRows,openingRows) {
  const users=pagesSheet_('TinerEX Пользователи',PAGES_USERS),rows=pagesRows_(users,PAGES_USERS.length);
  const index=rows.findIndex(row=>String(row[0])===String(id));
  if(index<0) throw new Error('user missing');
  const user=rows[index];
  fundRows=fundRows || pagesRows_(pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),GIFT_LEDGER.length);
  openingRows=openingRows || pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length);
  const earned=fundRows.filter(row=>String(row[1])===String(id)).reduce((sum,row)=>sum+Number(row[5]||0),0);
  const spent=openingRows.filter(row=>String(row[1])===String(id)).reduce((sum,row)=>sum+(row[8]==='gift_pending'?Number(row[10]||0):row[8]==='gift_delivered'?Number(row[11]||0):0),0);
  const initialized=user[13]!=='' && user[13]!=null;
  const hasBalance=user[12]!=='' && user[12]!=null;
  const balance=initialized?Math.round(Number(user[12])*100)+earned-Number(user[13])-spent+Number(user[14]):hasBalance?Math.round(Number(user[12])*100):earned-spent;
  if(!Number.isSafeInteger(balance) || balance<0) throw new Error('Проверьте кешбэк клиента в гривнах в столбце M.');
  if(!initialized || user[12]!==balance/100 || user[13]!==earned || user[14]!==spent) users.getRange(index+2,13,1,3).setValues([[balance/100,earned,spent]]);
  return balance;
}
function giftForOpening_(id,roll,pick,rows) {
  if(!Number.isInteger(roll) || roll<0 || roll>=10 || !Number.isInteger(pick) || pick<0 || pick>=6) return null;
  if(rows.some(row=>String(row[1])===String(id) && row[8]==='gift_pending')) return null;
  const balance=giftBalance_(id,null,rows);
  const tier=balance>=10000?{reserve:10000,gifts:['ring','diamond']}:balance>=5000?{reserve:5000,gifts:['cake','rocket','champagne']}:balance>=1500?{reserve:1500,gifts:['heart','bear']}:null;
  return tier?{id:tier.gifts[pick%tier.gifts.length],reserve:tier.reserve}:null;
}
function giftAction_(action,p) {
  if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
  if(action==='gift_admin') {
    const rows=pagesRows_(pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),GIFT_LEDGER.length);
    const credited=new Set(rows.map(row=>String(row[0])));
    const orders=pagesAllOrderRows_().map(pagesOrder_).filter(order=>order.status==='completed' && !credited.has(order.public_code));
    const openings=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length);
    const claims=openings.filter(row=>row[8]==='gift_pending').map(row=>({id:String(row[0]),user_id:String(row[1]),gift_id:String(row[4]).slice(5),name:SURPRISE_GIFTS[String(row[4]).slice(5)],reserve_kopecks:Number(row[10]),created_at:String(row[9])}));
    return {reserve_kopecks:rows.reduce((sum,row)=>sum+Number(row[5]||0),0),pending:orders.length,claims,customer_balance_kopecks:p.userId?giftBalance_(p.userId,rows,openings):undefined,orders:orders.reverse().slice(0,100).map(order=>({code:order.public_code,user_id:order.user_id,username:order.username,asset:order.asset,uah_amount:order.uah_amount}))};
  }
  if(action==='gift_notify_claim') return pagesLock_(()=>{
    const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length),now=Date.now(),claimed=[];
    for(let i=0;i<rows.length && claimed.length<5;i++) {
      const row=rows[i];
      if(row[8]!=='gift_pending' || row[14]==='sent' || Number(row[14]||0)>now || (p.code && String(row[0])!==String(p.code))) continue;
      sheet.getRange(i+2,15).setValue(now+120000);
      claimed.push({id:String(row[0]),user_id:String(row[1]),name:SURPRISE_GIFTS[String(row[4]).slice(5)],reserve_kopecks:Number(row[10])});
    }
    return {claims:claimed};
  });
  if(action==='gift_notify_settle') return pagesLock_(()=>{
    const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length),index=rows.findIndex(row=>String(row[0])===String(p.code));
    if(index>=0 && rows[index][8]==='gift_pending' && rows[index][14]!=='sent') sheet.getRange(index+2,15).setValue(p.sent?'sent':0);
    return {ok:true};
  });
  if(action==='gift_finish') return pagesLock_(()=>{
    const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length),index=rows.findIndex(row=>String(row[0])===String(p.code) && String(row[4]).indexOf('GIFT:')===0);
    if(index<0 || !['delivered','rejected'].includes(p.result)) throw new Error('Подарок не найден.');
    const row=rows[index],target=p.result==='delivered'?'gift_delivered':'gift_rejected';
    if(row[8]===target) return {already:true,opening:boxOpening_(row),user_id:String(row[1])};
    if(row[8]!=='gift_pending') throw new Error('Подарок уже обработан.');
    const actual=p.result==='delivered'?giftMoney_(p.actualCostUah):0;
    const reason=p.result==='rejected'?String(p.reason||'').trim().slice(0,300):'';
    if(p.result==='delivered' && (actual<=0 || actual>Number(row[10]))) throw new Error('Полная стоимость подарка должна быть больше 0 и не выше резерва.');
    if(p.result==='rejected' && reason.length<3) throw new Error('Укажите причину отмены.');
    row[8]=target;row[11]=actual;row[12]=new Date().toISOString();row[13]=String(p.adminId);row[15]=safeCell_(reason);
    sheet.getRange(index+2,9,1,8).setValues([row.slice(8,16)]);
    giftBalance_(row[1],null,rows);
    pagesEvent_(p.code,target,p.adminId,reason);
    return {already:false,opening:boxOpening_(row),user_id:String(row[1])};
  });
  if(action==='gift_accounting') return pagesLock_(()=>{
    const found=pagesFindOrder_(p.code);
    if(!found || found.order.status!=='completed') throw new Error('Расходы можно учесть только для выполненной заявки.');
    const purchase=giftMoney_(p.purchaseUah),fees=giftMoney_(p.feesUah);
    const sheet=pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),rows=pagesRows_(sheet,GIFT_LEDGER.length);
    const previous=rows.find(row=>String(row[0])===String(p.code));
    if(previous) {
      if(Number(previous[2])!==purchase || Number(previous[3])!==fees) throw new Error('Расходы уже учтены. Повторное изменение начисления запрещено.');
      giftBalance_(found.order.user_id);
      return {already:true,code:String(p.code),gift_kopecks:Number(previous[5]),profit_kopecks:Number(previous[4]),user_id:found.order.user_id};
    }
    const profit=Math.round(found.order.uah_amount*100)-purchase-fees;
    const gift=Math.floor(Math.max(0,profit)*20/100);
    sheet.appendRow([String(p.code),found.order.user_id,purchase,fees,profit,gift,new Date().toISOString(),String(p.adminId)]);
    giftBalance_(found.order.user_id);
    pagesEvent_(p.code,'gift_reserved',p.adminId,`${gift} kopecks`);
    return {already:false,code:String(p.code),gift_kopecks:gift,profit_kopecks:profit,user_id:found.order.user_id};
  });
  throw new Error('unknown gift action');
}

const BOX_IDS = ['daily','spark','pulse','legend'];
const BOX_ASSETS = ['NIKO','DOGS','GRAM'];
const BOX_OPENINGS = ['ID','Telegram ID','Request ID','Бокс','Приз','Количество микроединиц','Способ','Стоимость Tinerex (десятые)','Статус','Создан UTC','Резерв подарка, коп.','Стоимость подарка, коп.','Обработан UTC','Администратор','Уведомление (служебное)','Причина отмены'];
const BOX_WITHDRAWALS = ['ID','Telegram ID','Актив','Количество микроединиц','TON адрес','Статус','Создан UTC','Обновлен UTC'];
const BOX_DEFAULT_POOLS = Object.fromEntries(BOX_IDS.map(id=>[id,[
  {asset:'GRAM',amount:'0.0001',weight:80},
  {asset:'GRAM',amount:'0.0005',weight:15},
  {asset:'GRAM',amount:'0.001',weight:5}
]]));
function boxUnits_(value) {
  const match=/^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value));
  if (!match) return 0;
  const units=Number(match[1])*1000000+Number((match[2] || '').padEnd(6,'0'));
  return Number.isSafeInteger(units) && units>0 ? units : 0;
}
function boxAmount_(units) { return `${Math.floor(units/1000000)}.${String(units%1000000).padStart(6,'0')}`.replace(/\.?0+$/,''); }
function boxPool_(value) {
  const pool=typeof value==='string' ? JSON.parse(value) : value;
  if (!Array.isArray(pool) || pool.length!==3 || pool.some(item=>item.asset!=='GRAM' || boxUnits_(item.amount)<100 || boxUnits_(item.amount)>1000 || !Number.isInteger(Number(item.weight)) || Number(item.weight)<1 || Number(item.weight)>100) || pool.reduce((sum,item)=>sum+Number(item.weight),0)!==100) throw new Error('Настройте три приза GRAM от 0.0001 до 0.001 с суммой шансов 100%.');
  return pool.map(item=>({asset:item.asset,amount:boxAmount_(boxUnits_(item.amount)),weight:Number(item.weight)}));
}
function boxSettings_() {
  const sheet=pagesSheet_('TinerEX Настройки',['Параметр','Значение']);
  const saved=pagesSettings_();
  const defaults={CASE_COST_SPARK:'50',CASE_COST_PULSE:'100',CASE_COST_LEGEND:'250',CASE_MIN_NIKO:'1000',CASE_MIN_DOGS:'100',CASE_MIN_GRAM:'2'};
  for (const id of BOX_IDS) defaults[`CASE_GRAM_POOL_${id.toUpperCase()}`]=JSON.stringify(BOX_DEFAULT_POOLS[id]);
  for (const [key,value] of Object.entries(defaults)) if (!(key in saved)) {sheet.appendRow([key,value]);saved[key]=value;}
  const costs={spark:Number(saved.CASE_COST_SPARK)*10,pulse:Number(saved.CASE_COST_PULSE)*10,legend:Number(saved.CASE_COST_LEGEND)*10};
  const minimums=Object.fromEntries(BOX_ASSETS.map(asset=>[asset,String(saved[`CASE_MIN_${asset}`])]));
  const pools=Object.fromEntries(BOX_IDS.map(id=>[id,boxPool_(saved[`CASE_GRAM_POOL_${id.toUpperCase()}`])]));
  return {costs,minimums,pools};
}
function boxSettingWrite_(key,value) {
  const sheet=pagesSheet_('TinerEX Настройки',['Параметр','Значение']);
  const index=pagesRows_(sheet,2).findIndex(row=>row[0]===key);
  if (index<0) sheet.appendRow([key,value]); else sheet.getRange(index+2,2).setValue(value);
}
function boxUser_(id) {
  const sheet=pagesSheet_('TinerEX Пользователи',PAGES_USERS);
  const rows=pagesRows_(sheet,PAGES_USERS.length);
  const index=rows.findIndex(row=>String(row[0])===String(id));
  if (index<0) throw new Error('user missing');
  return {sheet,row:rows[index],rowNumber:index+2};
}
function boxOpening_(row) {
  const giftId=String(row[4]).indexOf('GIFT:')===0?String(row[4]).slice(5):'';
  return {id:String(row[0]),user_id:String(row[1]),box_id:String(row[3]),prize_asset:giftId?'GIFT':String(row[4]),prize_amount:boxAmount_(Number(row[5])),payment_method:String(row[6]),status:String(row[8]),created_at:row[9] instanceof Date ? row[9].toISOString() : String(row[9] || ''),...(giftId?{gift_id:giftId,gift_name:SURPRISE_GIFTS[giftId]}:{})};
}
function boxWithdrawal_(row) {return {id:String(row[0]),user_id:String(row[1]),asset:String(row[2]),amount:boxAmount_(Number(row[3])),amount_units:Number(row[3]),payout_address:String(row[4]),status:String(row[5])};}
function boxCode_(sheet,rows) {
  const codes=new Set((rows || pagesRows_(sheet,1)).map(row=>String(row[0])));
  let code;do {code=String(Math.floor(100000+Math.random()*900000));} while(codes.has(code));
  return code;
}
function boxStatus_(id,settings=boxSettings_()) {
  const user=boxUser_(id).row;
  const opened=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length).filter(row=>String(row[1])===String(id));
  const allWithdrawals=pagesRows_(pagesSheet_('TinerEX Выводы бокса',BOX_WITHDRAWALS),BOX_WITHDRAWALS.length).filter(row=>String(row[1])===String(id));
  const prizeUnits=Object.fromEntries(BOX_ASSETS.map(asset=>[asset,opened.filter(row=>row[4]===asset).reduce((sum,row)=>sum+Number(row[5] || 0),0)-allWithdrawals.filter(row=>row[2]===asset && row[5]!=='rejected').reduce((sum,row)=>sum+Number(row[3] || 0),0)]));
  const prize_balances=Object.fromEntries(BOX_ASSETS.map(asset=>[asset,Number(boxAmount_(Math.max(0,prizeUnits[asset])))]));
  const lastFree=opened.filter(row=>row[6]==='free').at(-1);
  const nextFree=lastFree?Date.parse(String(lastFree[9]))+86400000:0;
  const spent=opened.filter(row=>row[6]==='tinerex').reduce((sum,row)=>sum+Number(row[7] || 0),0);
  const usedBonus=opened.filter(row=>row[6]==='referral').length;
  return {server_now:Date.now(),next_free_at:Number.isFinite(nextFree)?nextFree:0,bonus_opens:Math.max(0,Number(user[7] || 0)-usedBonus),florcoin_balance_tenths:pagesBalance_(id),case_costs_tenths:settings.costs,prize_balances,case_minimums:settings.minimums,withdrawals:allWithdrawals.reverse().slice(0,20).map(boxWithdrawal_),history:opened.reverse().slice(0,30).map(boxOpening_)};
}

function pagesAction_(action,p) {
  if(action.indexOf('gift_')===0) return giftAction_(action,p);
  if(action==='archive_unpaid') {
    if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    return pagesLock_(()=>pagesArchiveUnpaid_());
  }
  if(action.indexOf('case_reminder_')===0) return caseReminderAction_(action,p);
  if(action.indexOf('broadcast_')===0) return broadcastAction_(action,p);
  if (action==='admin_setting') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    if (!['USD_UAH_RATE','MY_BANK_CARD','CASHBACK_PERCENT','ASSET_USD_DOGS','ASSET_USD_GRAM','ASSET_USD_TRUMP','ASSET_USD_DASH'].includes(p.key)) throw new Error('invalid setting');
    const value=String(p.value || '').trim();
    if (p.key==='USD_UAH_RATE' && (!(Number(value)>=1) || Number(value)>1000)) throw new Error('invalid rate');
    if (p.key==='MY_BANK_CARD' && !/^\d{16,19}$/.test(value)) throw new Error('invalid card');
    if (p.key==='CASHBACK_PERCENT' && (!Number.isFinite(Number(value)) || Number(value)<0 || Number(value)>=50)) throw new Error('invalid cashback');
    if (p.key.indexOf('ASSET_USD_')===0 && (!/^\d+(?:\.\d{1,10})?$/.test(value) || !(Number(value)>0) || Number(value)>1000000)) throw new Error('invalid asset price');
    pagesSettings_();
    const sheet=pagesSheet_('TinerEX Настройки',['Параметр','Значение']);
    const index=pagesRows_(sheet,2).findIndex(row=>row[0]===p.key);
    sheet.getRange(index+2,2).setValue(value);
    pagesEvent_('',`setting_${p.key}`,p.adminId,p.key==='MY_BANK_CARD'?`•••• ${value.slice(-4)}`:value);
    return {value};
  });
  if (action==='settings') {
    const settings=pagesSettings_();
    return {usdUahRate:Number(settings.USD_UAH_RATE),card:settings.MY_BANK_CARD || '',cashbackPercent:Number(settings.CASHBACK_PERCENT || 0),assetPrices:{DOGS:Number(settings.ASSET_USD_DOGS),GRAM:Number(settings.ASSET_USD_GRAM),TRUMP:Number(settings.ASSET_USD_TRUMP),DASH:Number(settings.ASSET_USD_DASH)}};
  }
  if (action==='bootstrap') {
    const user=pagesLock_(()=>pagesUser_(p.user,p.startParam));
    const all=pagesAllOrderRows_().map(pagesOrder_);
    const referrals=pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length).filter(row=>String(row[3])===user.tg_id);
    const invited=referrals.length;
    const orders=all.filter(order=>order.user_id===user.tg_id && order.status!=='cancelled').reverse().slice(0,50);
    return {user,invited,referralEarned:pagesReferralTotal_(user.tg_id),referrals:referrals.slice(-50).reverse().map(row=>({tg_id:String(row[0]),username:String(row[1] || '').replace(/^'/,''),first_name:String(row[2] || '').replace(/^'/,''),photo_url:String(row[8] || ''),joined_at:row[4] instanceof Date ? row[4].toISOString() : String(row[4] || ''),bonus_credited:Boolean(Number(row[6])),referral_tinerex_tenths:Number(row[9])||0})),orders:orders.map(pagesPublicOrder_),rewardPending:orders.filter(order=>order.status==='completed' && order.cashback_rewarded && !order.cashback_revealed && order.cashback_florcoin_tenths>0).map(order=>({id:order.id,public_code:order.public_code,cashback_florcoin_tenths:order.cashback_florcoin_tenths}))};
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
    const all=pagesAllOrderRows_();
    const sheet=pagesDraftSheet_();
    const existing=all.map(pagesOrder_).find(order=>order.request_id===requestId && order.user_id===user.tg_id);
    if (existing) return {order:pagesPublicOrder_(existing)};
    const settings=pagesSettings_();
    if (!/^\d{16,19}$/.test(String(settings.MY_BANK_CARD || '').replace(/\s/g,''))) throw new Error('bank card not set');
    const codes=new Set(all.map(row=>String(row[0])));
    let code;
    do {code=String(Math.floor(100000+Math.random()*900000));} while(codes.has(code));
    const now=new Date().toISOString();
    const cashback=Math.round(Math.round(Number(p.uahAmount)*100)*Number(settings.CASHBACK_PERCENT || 0)/100);
    const row=[code,requestId,user.tg_id,safeCell_(user.username),safeCell_(user.first_name),p.asset,p.network,Number(p.uahAmount),Number(p.cryptoAmount),safeCell_(p.recipient),String(settings.MY_BANK_CARD),'pending_payment','','',now,now,cashback,0,0];
    sheet.appendRow(row);
    pagesEvent_(code,'created',user.tg_id,`${p.asset} ${p.uahAmount} UAH`);
    return {order:pagesPublicOrder_(pagesOrder_(row.map(String)))};
  });
  if (action==='cancel') return pagesLock_(()=>{
    const found=pagesFindOrder_(p.code);
    if(!found || found.order.user_id!==String(p.actorId)) throw new Error('order not found');
    if(found.order.status==='cancelled') return {order:pagesPublicOrder_(found.order),already:true};
    if(found.order.status!=='pending_payment' || found.order.receipt_file_id) throw new Error('Заявка уже отправлена на проверку. Отменить её нельзя.');
    const now=new Date().toISOString();
    found.sheet.getRange(found.rowNumber,12).setValue('cancelled');
    found.sheet.getRange(found.rowNumber,16).setValue(now);
    pagesEvent_(p.code,'cancelled',p.actorId,'Клиент отменил черновик');
    return {order:pagesPublicOrder_({...found.order,status:'cancelled',updated_at:now})};
  });
  if (action==='paid') return pagesLock_(()=>{
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.user_id!==String(p.actorId)) throw new Error('order not found');
    if (found.order.status==='waiting_admin') return {order:found.order,already:true};
    if (found.order.status!=='pending_payment' || !String(p.fileId || '')) throw new Error('order not payable');
    const now=new Date().toISOString();
    if(found.draft) {
      const row=found.sheet.getRange(found.rowNumber,1,1,PAGES_ORDERS.length).getValues()[0];
      row[11]='waiting_admin';row[12]=String(p.fileId);row[15]=now;
      pagesOrderSheet_().appendRow(row);
      SpreadsheetApp.flush();
      found.sheet.deleteRow(found.rowNumber);
    } else found.sheet.getRange(found.rowNumber,12,1,5).setValues([['waiting_admin',String(p.fileId),'',found.order.created_at,now]]);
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
      pagesBalance_(found.order.user_id);
      const users=pagesSheet_('TinerEX Пользователи',PAGES_USERS);
      const rows=pagesRows_(users,PAGES_USERS.length);
      const buyerIndex=rows.findIndex(row=>String(row[0])===String(found.order.user_id));
      if (buyerIndex<0) throw new Error('buyer missing');
      const cashback=found.order.cashback_florcoin_tenths;
      users.getRange(buyerIndex+2,6,1,1).setValues([[Number(rows[buyerIndex][5] || 0)+cashback/10]]);
      found.sheet.getRange(found.rowNumber,18,1,1).setValues([[1]]);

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
  if (action==='case_status') return pagesLock_(()=>boxStatus_(p.userId));
  if (action==='case_open') return pagesLock_(()=>{
    const id=String(p.user?.id || '');
    if (!/^\d{1,20}$/.test(id) || !BOX_IDS.includes(p.boxId) || !/^[0-9a-f-]{36}$/i.test(String(p.requestId || '')) || !Number.isInteger(p.roll) || p.roll<0 || p.roll>99) throw new Error('invalid box request');
    const openings=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS);
    const rows=pagesRows_(openings,BOX_OPENINGS.length);
    const prior=rows.find(row=>String(row[1])===id && row[2]===p.requestId);
    if (prior) {if(String(prior[4]).indexOf('GIFT:')===0) giftBalance_(id,null,rows);return {opening:boxOpening_(prior),status:boxStatus_(id),replayed:true};}
    const settings=boxSettings_(),status=boxStatus_(id,settings),now=Date.now();
    let method='tinerex',cost=0;
    if (p.boxId==='daily') {
      if (now>=status.next_free_at) method='free';
      else if (status.bonus_opens>0) method='referral';
      else throw new Error('Бесплатный бокс ещё не доступен.');
    } else {
      cost=settings.costs[p.boxId];
      if (!Number.isSafeInteger(cost) || cost<=0 || status.florcoin_balance_tenths<cost) throw new Error('Недостаточно Tinerex для этого бокса.');
    }
    const pool=settings.pools[p.boxId];let pick=p.roll;
    const prize=pool.find(item=>(pick-=item.weight)<0);
    if (!prize) throw new Error('invalid prize pool');
    const gift=method==='free'?giftForOpening_(id,p.giftRoll,p.giftPick,rows):null;
    const units=gift?1000000:boxUnits_(prize.amount),code=boxCode_(openings,rows),created=new Date(now).toISOString();
    const row=[code,id,p.requestId,p.boxId,gift?`GIFT:${gift.id}`:prize.asset,units,method,cost,gift?'gift_pending':'credited',created];
    if(gift) row.push(gift.reserve,0,'','',0,'');
    openings.appendRow(row);
    if(gift) giftBalance_(id,null,[...rows,row]);
    pagesEvent_(code,'case_opened',id,`${p.boxId}: ${prize.amount} ${prize.asset}`);
    const opening=boxOpening_(row);
    const updated={...status,server_now:now,
      next_free_at:method==='free'?now+86400000:status.next_free_at,
      bonus_opens:status.bonus_opens-(method==='referral'?1:0),
      florcoin_balance_tenths:cost>0?pagesBalance_(id):status.florcoin_balance_tenths,
      prize_balances:gift?status.prize_balances:{...status.prize_balances,[prize.asset]:Number(boxAmount_(Math.round(Number(status.prize_balances[prize.asset] || 0)*1000000)+units))},
      history:[opening,...status.history].slice(0,30)};
    return {opening,status:updated};
  });
  if (action==='case_withdraw') return pagesLock_(()=>{
    const id=String(p.userId || ''),asset=String(p.asset || ''),address=String(p.address || '').trim();
    if (!/^\d{1,20}$/.test(id) || !BOX_ASSETS.includes(asset) || !/^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/.test(address)) throw new Error('Укажите корректный TON-адрес.');
    const status=boxStatus_(id);
    const minimum=boxUnits_(status.case_minimums[asset]);
    const available=Math.round(Number(status.prize_balances[asset] || 0)*1000000);
    if (available<minimum || minimum<=0) throw new Error('Баланс меньше минимальной суммы вывода.');
    const sheet=pagesSheet_('TinerEX Выводы бокса',BOX_WITHDRAWALS),code=boxCode_(sheet),now=new Date().toISOString();
    const row=[code,id,asset,available,safeCell_(address),'waiting_admin',now,now];
    sheet.appendRow(row);
    pagesEvent_(code,'case_withdraw_requested',id,`${boxAmount_(available)} ${asset}`);
    return {withdrawal:boxWithdrawal_(row),status:boxStatus_(id)};
  });
  if (action==='case_admin') {
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const settings=boxSettings_();
    const withdrawals=pagesRows_(pagesSheet_('TinerEX Выводы бокса',BOX_WITHDRAWALS),BOX_WITHDRAWALS.length).filter(row=>row[5]==='waiting_admin').reverse().slice(0,100).map(boxWithdrawal_);
    return {...settings,withdrawals};
  }
  if (action==='case_costs') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const costs=Object.fromEntries(BOX_IDS.slice(1).map(id=>[id,Number(p.costs?.[id])]));
    if (Object.values(costs).some(value=>!Number.isSafeInteger(value) || value<1 || value>1000000)) throw new Error('Неверная цена бокса.');
    for (const id of BOX_IDS.slice(1)) boxSettingWrite_(`CASE_COST_${id.toUpperCase()}`,String(costs[id]));
    return {costs:boxSettings_().costs};
  });
  if (action==='case_minimums') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const minimums=Object.fromEntries(BOX_ASSETS.map(asset=>[asset,String(p.minimums?.[asset] || '')]));
    if (Object.values(minimums).some(value=>!boxUnits_(value))) throw new Error('Неверный минимум вывода.');
    for (const asset of BOX_ASSETS) boxSettingWrite_(`CASE_MIN_${asset}`,minimums[asset]);
    return {minimums:boxSettings_().minimums};
  });
  if (action==='case_prizes') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId)) || !BOX_IDS.includes(p.boxId)) throw new Error('forbidden');
    const pool=boxPool_(p.prizes);
    boxSettingWrite_(`CASE_GRAM_POOL_${p.boxId.toUpperCase()}`,JSON.stringify(pool));
    return {pools:boxSettings_().pools};
  });
  if (action==='case_finish_withdrawal') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId)) || !['delivered','rejected'].includes(p.result)) throw new Error('forbidden');
    const sheet=pagesSheet_('TinerEX Выводы бокса',BOX_WITHDRAWALS);
    const rows=pagesRows_(sheet,BOX_WITHDRAWALS.length),index=rows.findIndex(row=>String(row[0])===String(p.id));
    if (index<0 || rows[index][5]!=='waiting_admin') throw new Error('withdrawal already processed');
    const item=boxWithdrawal_(rows[index]);
    sheet.getRange(index+2,6,1,3).setValues([[p.result,rows[index][6],new Date().toISOString()]]);
    pagesEvent_(item.id,`case_withdraw_${p.result}`,p.adminId,`${item.amount} ${item.asset}`);
    return {withdrawal:{...item,status:p.result}};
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
function broadcastAction_(action,p) {
  const jobs=()=>pagesSheet_('TinerEX Рассылки',['ID','Админ','Текст','Фото Telegram','Создана','Статус','Получателей']);
  const recipients=()=>pagesSheet_('TinerEX Получатели рассылки',['Рассылка','Telegram ID','Статус','Попытка','Повтор после','Ошибка']);
  const find=()=>{
    const rows=pagesRows_(jobs(),7),index=rows.findIndex(row=>String(row[0])===String(p.id));
    if(index<0) throw new Error('Рассылка не найдена.');
    if(String(rows[index][1])!==String(p.adminId)) throw new Error('forbidden');
    return {row:rows[index],index:index+2};
  };
  const stats=row=>{
    const counts={pending:0,sending:0,sent:0,failed:0,uncertain:0};
    for(const r of pagesRows_(recipients(),6).filter(r=>String(r[0])===String(row[0]))) counts[r[2]]=(counts[r[2]]||0)+1;
    return {id:String(row[0]),status:row[5],total:Number(row[6]),...counts};
  };
  if(action==='broadcast_test') return pagesLock_(()=>{
    if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const existing=pagesRows_(jobs(),7).find(r=>String(r[0])===p.id);
    if(existing) return stats(existing);
    jobs().appendRow([p.id,String(p.adminId),JSON.stringify(p.text),p.photoId||'',Date.now(),'tested',0]);
    return {id:p.id,status:'tested',total:0};
  });
  if(action==='broadcast_start') return pagesLock_(()=>{
    if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const job=find();
    if(job.row[5]!=='tested') return stats(job.row);
    if(Date.now()-Number(job.row[4])>86400000) throw new Error('Сначала отправьте новую проверку себе.');
    const active=pagesRows_(jobs(),7).some(r=>r[5]==='running');
    if(active) throw new Error('Дождитесь завершения предыдущей рассылки.');
    const ids=[...new Set(pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length).map(r=>String(r[0])).filter(id=>/^[1-9][0-9]{0,19}$/.test(id)))];
    if(!ids.length) throw new Error('В базе пока нет получателей.');
    const sheet=recipients(),rows=ids.map(id=>[p.id,id,'pending','',0,'']);
    const existing=pagesRows_(sheet,6).some(r=>String(r[0])===String(p.id));
    if(!existing) sheet.getRange(sheet.getLastRow()+1,1,rows.length,6).setValues(rows);
    jobs().getRange(job.index,6,1,2).setValues([['running',ids.length]]);
    return stats([...job.row.slice(0,5),'running',ids.length]);
  });
  if(action==='broadcast_status') {
    if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    if(!p.id) {
      const rows=pagesRows_(jobs(),7).filter(r=>String(r[1])===String(p.adminId));
      return {campaigns:rows.slice(-10).reverse().map(stats)};
    }
    return stats(find().row);
  }
  if(action==='broadcast_batch') return pagesLock_(()=>{
    const job=pagesRows_(jobs(),7).find(r=>r[5]==='running');
    if(!job) return {items:[]};
    const sheet=recipients(),rows=pagesRows_(sheet,6),items=[],now=Date.now();
    rows.forEach((r,index)=>{
      if(String(r[0])!==String(job[0])) return;
      if(r[2]==='sending' && now-Number(r[4])>900000) {
        sheet.getRange(index+2,3,1,4).setValues([['uncertain',r[3],0,'Неизвестен результат отправки']]);
      }
      if(items.length>=15 || r[2]!=='pending' || Number(r[4])>now) return;
      const token=Utilities.getUuid();
      sheet.getRange(index+2,3,1,3).setValues([['sending',token,now]]);
      items.push({row:index+2,token,userId:String(r[1])});
    });
    if(!items.length) {
      const current=stats(job);
      if(!current.pending && !current.sending) {
        const index=pagesRows_(jobs(),7).findIndex(r=>String(r[0])===String(job[0]));
        jobs().getRange(index+2,6).setValue('completed');
      }
    }
    return {id:String(job[0]),text:JSON.parse(String(job[2])),photoId:String(job[3]||''),items};
  });
  if(action==='broadcast_settle') return pagesLock_(()=>{
    const sheet=recipients();
    for(const item of p.items||[]) {
      if(!Number.isInteger(item.row)||item.row<2) continue;
      const row=sheet.getRange(item.row,1,1,6).getValues()[0];
      if(row[2]!=='sending'||row[3]!==item.token) continue;
      if(!['sent','failed','uncertain','pending'].includes(item.status)) continue;
      sheet.getRange(item.row,3,1,4).setValues([[item.status,item.token,Number(item.retryAt)||0,safeCell_(String(item.error||'').slice(0,150))]]);
    }
    return {ok:true};
  });
  throw new Error('Unknown broadcast action');
}
function caseReminderLatest_() {
  const latest=new Map();
  for(const row of pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length)) {
    if(row[6]!=='free') continue;
    const time=Date.parse(String(row[9]));
    if(Number.isFinite(time)) latest.set(String(row[1]),{cycle:String(row[0])+':'+time,due:time+86400000});
  }
  return latest;
}
function caseReminderAction_(action,p) {
  return pagesLock_(()=>{
    const sheet=pagesSheet_('TinerEX Напоминания',['Telegram ID','Цикл','Доступен с','Статус','Попытка','Повтор после','Ошибка']);
    const rows=pagesRows_(sheet,7),now=Date.now();
    if(action==='case_reminder_batch') {
      const latest=caseReminderLatest_(),byCycle=new Map(rows.map((row,index)=>[String(row[0])+':'+row[1],{row,index:index+2}]));
      const users=new Set(pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length).map(row=>String(row[0])));
      const items=[];
      for(const [userId,current] of latest) {
        if(!users.has(userId)||current.due>now||items.length>=5) continue;
        const entry=byCycle.get(userId+':'+current.cycle);
        if(entry && entry.row[3]==='sending' && now-Number(entry.row[5])>900000) {
          sheet.getRange(entry.index,4,1,4).setValues([['uncertain',entry.row[4],0,'Результат отправки неизвестен']]);
          continue;
        }
        if(entry && (entry.row[3]!=='pending'||Number(entry.row[5])>now)) continue;
        const token=Utilities.getUuid(),position=entry?entry.index:sheet.getLastRow()+1;
        sheet.getRange(position,1,1,7).setValues([[userId,current.cycle,current.due,'sending',token,now,'']]);
        items.push({row:position,userId,cycle:current.cycle,token});
      }
      return {items};
    }
    if(!Number.isInteger(p.row)||p.row<2) throw new Error('invalid reminder');
    const row=sheet.getRange(p.row,1,1,7).getValues()[0];
    if(row[3]!=='sending'||row[4]!==p.token) return {valid:false};
    if(action==='case_reminder_check') {
      const current=caseReminderLatest_().get(String(row[0]));
      if(!current || current.cycle!==String(row[1]) || current.due>now) {
        sheet.getRange(p.row,4).setValue('superseded');
        return {valid:false};
      }
      return {valid:true};
    }
    if(action==='case_reminder_settle') {
      if(!['sent','failed','uncertain','pending'].includes(p.status)) throw new Error('invalid reminder state');
      sheet.getRange(p.row,4,1,4).setValues([[p.status,p.token,Number(p.retryAt)||0,safeCell_(String(p.error||'').slice(0,150))]]);
      return {ok:true};
    }
    throw new Error('invalid reminder action');
  });
}
