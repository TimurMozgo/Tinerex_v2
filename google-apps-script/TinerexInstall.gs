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
const PAGES_USERS = ['Telegram ID','Username','Имя','Реферер ID','Создан UTC','Баланс Tinerex','Реферальное открытие начислено','Бонусные открытия','Аватар URL','Реферальная награда Tinerex (десятые)','Учтено реферальных (служебное)','Учтено расходов (служебное)','Кешбэк клиента за покупки, грн','Учтено подарочных начислений, коп. (служебное)','Учтено подарочных расходов, коп. (служебное)','Учтено кешбэка Tinerex (десятые)','Учтено продаж подарков Tinerex (десятые)'];
const PAGES_ORDERS = ['Код','Request ID','Telegram ID','Username','Имя','Товар','Сеть','Сумма UAH','Количество','Получатель','Карта','Статус','Telegram file_id чека','Причина отказа','Создан UTC','Обновлен UTC','Кешбэк Tinerex (десятые)','Кешбэк начислен','Награда показана','Уведомление решения ожидает'];
const PAGES_EVENTS = ['Время UTC','Код','Действие','Telegram ID','Описание'];
const PAGES_ADMINS = ['6088315974','1246079025'];
const APP_RELEASE = '20261220-maintenance1';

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
  const defaults = [['MAINTENANCE_ENABLED','0'],['USD_UAH_RATE','60'],['MY_BANK_CARD',''],['CASHBACK_PERCENT','2'],['GIFT_STAR_COST_UAH','0.9'],['ASSET_USD_DOGS','0.00002538'],['ASSET_USD_GRAM','0.897'],['ASSET_USD_TRUMP','0.873'],['ASSET_USD_DASH','33.12']];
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
  const openings=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length).filter(r=>String(r[1])===String(id));
  const spent=openings.filter(r=>r[6]==='tinerex').reduce((sum,r)=>sum+Number(r[7]||0),0);
  const sales=openings.filter(r=>r[8]==='gift_sold').reduce((sum,r)=>sum+Number(r[17]||0),0);
  const initialized=row[10]!=='' && row[10]!=null;
  const earned=pagesAllOrderRows_().filter(r=>String(r[2])===String(id) && r[11]==='completed').reduce((sum,r)=>sum+Number(r[16]||0),0);
  const cashInitialized=row[15]!=='' && row[15]!=null;
  let available=Math.round(Number(row[5]||0)*10)+referrals-(initialized?Number(row[10]):0)-(initialized?spent-Number(row[11]):0)+(cashInitialized?earned-Number(row[15]):0)+sales-Number(row[16]||0);
  if(!Number.isSafeInteger(available)) throw new Error('Проверьте баланс Tinerex в столбце F.');
  available=Math.max(0,available);
  if(!initialized || !cashInitialized || Number(row[5])!==available/10 || Number(row[10])!==referrals || Number(row[11])!==spent || Number(row[15])!==earned || Number(row[16]||0)!==sales) {
    row[5]=available/10;row[10]=referrals;row[11]=spent;row[15]=earned;row[16]=sales;
    sheet.getRange(index+2,6,1,12).setValues([row.slice(5,17)]);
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
function pagesUserLock_(actorId,callback) {
  return pagesLock_(()=>{
    if(!PAGES_ADMINS.includes(String(actorId))&&String(pagesSettings_().MAINTENANCE_ENABLED)==='1')throw new Error('MAINTENANCE');
    return callback();
  });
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
const SURPRISE_GIFTS={heart:'Сердце',bear:'Медведь',cake:'Торт',rocket:'Ракета',champagne:'Шампанское',ring:'Кольцо',diamond:'Бриллиант',rose:'Роза',giftbox:'Подарочная коробка',bouquet:'Букет',cup:'Кубок'};
const GIFT_STARS={heart:15,bear:15,rose:25,giftbox:25,cake:50,rocket:50,champagne:50,bouquet:50,ring:100,diamond:100,cup:100};
function giftBalance_(id,fundRows,openingRows) {
  const users=pagesSheet_('TinerEX Пользователи',PAGES_USERS),rows=pagesRows_(users,PAGES_USERS.length);
  const index=rows.findIndex(row=>String(row[0])===String(id));
  if(index<0) throw new Error('user missing');
  const user=rows[index];
  fundRows=fundRows || pagesRows_(pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),GIFT_LEDGER.length);
  openingRows=openingRows || pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length);
  const earned=fundRows.filter(row=>String(row[1])===String(id)).reduce((sum,row)=>sum+Number(row[5]||0),0);
  const spent=openingRows.filter(row=>String(row[1])===String(id)).reduce((sum,row)=>sum+(['gift_inventory','gift_pending','gift_sold'].includes(row[8])?Number(row[10]||0):row[8]==='gift_delivered'?Number(row[11]||0):0),0);
  const initialized=user[13]!=='' && user[13]!=null;
  const hasBalance=user[12]!=='' && user[12]!=null;
  const balance=initialized?Math.round(Number(user[12])*100)+earned-Number(user[13])-spent+Number(user[14]):hasBalance?Math.round(Number(user[12])*100):earned-spent;
  if(!Number.isSafeInteger(balance) || balance<0) throw new Error('Проверьте кешбэк клиента в гривнах в столбце M.');
  if(!initialized || user[12]!==balance/100 || user[13]!==earned || user[14]!==spent) users.getRange(index+2,13,1,3).setValues([[balance/100,earned,spent]]);
  return balance;
}
function giftForOpening_(id,roll,pick,rows) {
  if(!Number.isInteger(roll) || roll<0 || roll>=10 || !Number.isInteger(pick) || pick<0 || pick>=60) return null;
  if(rows.some(row=>String(row[1])===String(id) && row[8]==='gift_pending')) return null;
  const balance=giftBalance_(id,null,rows);
  const settings=pagesSettings_();
  const medium=3000;
  const tier=balance>=10000?{reserve:10000,gifts:['ring','diamond','cup']}:balance>=5000?{reserve:5000,gifts:['cake','rocket','champagne','bouquet']}:balance>=medium?{reserve:medium,gifts:['rose','giftbox']}:balance>=2000?{reserve:2000,gifts:['heart','bear']}:null;
  return tier?{id:tier.gifts[pick%tier.gifts.length],reserve:tier.reserve}:null;
}
function giftAction_(action,p) {
  if(!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
  if(action==='gift_admin') {
    const rows=pagesRows_(pagesSheet_('TinerEX Подарочный фонд',GIFT_LEDGER),GIFT_LEDGER.length);
    const credited=new Set(rows.map(row=>String(row[0])));
    const orders=pagesAllOrderRows_().map(pagesOrder_).filter(order=>order.status==='completed' && !credited.has(order.public_code));
    const openings=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length);
    const owners=operatorOwners_();
    const claims=openings.filter(row=>row[8]==='gift_pending').map(row=>({id:String(row[0]),user_id:String(row[1]),gift_id:String(row[4]).slice(5),name:SURPRISE_GIFTS[String(row[4]).slice(5)],reserve_kopecks:Number(row[10]),created_at:String(row[9]),owner:owners['gift:'+row[0]] || ''}));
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
    if(p.enforceOwner) operatorRequire_('gift',p.code,p.adminId);
    if(row[8]===target) {giftBalance_(row[1],null,rows);return {already:true,opening:boxOpening_(row),user_id:String(row[1])};}
    if(row[8]!=='gift_pending') throw new Error('Подарок уже обработан.');
    if(starsGiftBusy_(p.code)) throw new Error('Отправка уже началась или требует проверки. Повторная выдача заблокирована.');
    const actual=p.result==='delivered'?(p.actualCostUah!=null&&p.actualCostUah!==''?giftMoney_(p.actualCostUah):Number(row[10])):0;
    const reason=p.result==='rejected'?String(p.reason||'').trim().slice(0,300):'';
    if(p.result==='delivered' && (actual<=0 || actual>Number(row[10]))) throw new Error('Полная стоимость подарка должна быть больше 0 и не выше резерва.');
    if(p.result==='rejected' && reason.length<3) throw new Error('Укажите причину отмены.');
    row[8]=target;row[11]=actual;row[12]=new Date().toISOString();row[13]=String(p.adminId);row[15]=safeCell_(reason);
    row[16]=1;
    sheet.getRange(index+2,9,1,9).setValues([row.slice(8,17)]);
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

// Client choices never accept an amount or a recipient from the browser.
// The opening row is the durable operation record; balances recover from it.
function inventoryAction_(action,p) {
  return pagesUserLock_(p.actorId,()=>{
    if(!/^\d{1,20}$/.test(String(p.actorId)) || !/^\d{6}$/.test(String(p.code))) throw new Error('Подарок не найден.');
    const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length);
    const index=rows.findIndex(row=>String(row[0])===String(p.code) && String(row[1])===String(p.actorId) && String(row[4]).indexOf('GIFT:')===0);
    if(index<0) throw new Error('Подарок не найден.');
    const row=rows[index],target=action==='inventory_sell'?'gift_sold':action==='inventory_withdraw'?'gift_pending':'';
    if(!target) throw new Error('Неизвестное действие.');
    if(row[8]===target || (action==='inventory_withdraw'&&row[8]==='gift_delivered')) {giftBalance_(p.actorId,null,rows);return {already:true,opening:boxOpening_(row),status:boxStatus_(p.actorId)};}
    if(row[8]!=='gift_inventory') throw new Error('Этот подарок уже продан или передан на вывод.');
    const giftId=String(row[4]).slice(5);
    if(Number(row[17])!==GIFT_STARS[giftId]*10 || !(Number(row[17])>0)) throw new Error('Не удалось определить стоимость подарка.');
    row[8]=target;row[16]=target==='gift_pending'?1:0;row[19]=new Date().toISOString();
    sheet.getRange(index+2,9,1,12).setValues([row.slice(8,20)]);
    giftBalance_(p.actorId,null,rows);
    return {already:false,opening:boxOpening_(row),status:boxStatus_(p.actorId)};
  });
}

const BOX_IDS = ['daily','spark','pulse','legend'];
const BOX_ASSETS = ['NIKO','DOGS','GRAM'];
const BOX_OPENINGS = ['ID','Telegram ID','Request ID','Бокс','Приз','Количество микроединиц','Способ','Стоимость Tinerex (десятые)','Статус','Создан UTC','Резерв подарка, коп.','Стоимость подарка, коп.','Обработан UTC','Администратор','Уведомление (служебное)','Причина отмены','Уведомление ожидает','Продажа за Tinerex (десятые)','Цена подарка Stars','Выбор клиента UTC'];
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
  return {id:String(row[0]),user_id:String(row[1]),box_id:String(row[3]),prize_asset:giftId?'GIFT':String(row[4]),prize_amount:boxAmount_(Number(row[5])),payment_method:String(row[6]),status:String(row[8]),created_at:row[9] instanceof Date ? row[9].toISOString() : String(row[9] || ''),...(giftId?{gift_id:giftId,gift_name:SURPRISE_GIFTS[giftId],gift_stars:Number(row[18])||GIFT_STARS[giftId],sell_tinerex_tenths:Number(row[17])||0}:{})};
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
  const inventory=opened.filter(row=>String(row[4]).indexOf('GIFT:')===0 && ['gift_inventory','gift_pending'].includes(row[8])).reverse().map(boxOpening_);
  return {server_now:Date.now(),next_free_at:Number.isFinite(nextFree)?nextFree:0,bonus_opens:Math.max(0,Number(user[7] || 0)-usedBonus),florcoin_balance_tenths:pagesBalance_(id),case_costs_tenths:settings.costs,prize_balances,case_minimums:settings.minimums,withdrawals:allWithdrawals.reverse().slice(0,20).map(boxWithdrawal_),inventory,history:opened.reverse().slice(0,30).map(boxOpening_)};
}

function pagesAction_(action,p) {
  if(action==='release_info') return {release:APP_RELEASE,starsPayments:'20261220-maintenance1'};
  if(action.indexOf('stars_')===0) return starsAction_(action,p);
  if(action.indexOf('operator_')===0) return operatorAction_(action,p);
  if(action.indexOf('notify_')===0) return notifyAction_(action,p);
  if(action.indexOf('gift_')===0) return giftAction_(action,p);
  if(action.indexOf('inventory_')===0) return inventoryAction_(action,p);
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
  if(action==='maintenance_set')return pagesLock_(()=>{
    if(!PAGES_ADMINS.includes(String(p.adminId)))throw new Error('Нет доступа');
    if(typeof p.enabled!=='boolean')throw new Error('Неверное состояние технических работ.');
    const value=p.enabled?'1':'0';boxSettingWrite_('MAINTENANCE_ENABLED',value);
    pagesEvent_('','maintenance',p.adminId,value);
    return {enabled:p.enabled,updatedAt:new Date().toISOString()};
  });
  if (action==='settings') {
    const settings=pagesSettings_();
    return {maintenance:String(settings.MAINTENANCE_ENABLED)==='1',usdUahRate:Number(settings.USD_UAH_RATE),card:settings.MY_BANK_CARD || '',cashbackPercent:Number(settings.CASHBACK_PERCENT || 0),assetPrices:{DOGS:Number(settings.ASSET_USD_DOGS),GRAM:Number(settings.ASSET_USD_GRAM),TRUMP:Number(settings.ASSET_USD_TRUMP),DASH:Number(settings.ASSET_USD_DASH)}};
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
  if (action==='create') return pagesUserLock_(p.user?.id,()=>{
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
  if (action==='cancel') return pagesUserLock_(p.actorId,()=>{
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
  if (action==='paid') return pagesUserLock_(p.actorId,()=>{
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.user_id!==String(p.actorId)) throw new Error('order not found');
    if (found.order.status==='waiting_admin') return {order:found.order,already:true};
    if (found.order.status!=='pending_payment' || !String(p.fileId || '')) throw new Error('order not payable');
    const now=new Date().toISOString();
    if(found.draft) {
      const row=found.sheet.getRange(found.rowNumber,1,1,PAGES_ORDERS.length).getValues()[0];
      row[11]='waiting_admin';row[12]=String(p.fileId);row[15]=now;row[19]=1;
      pagesOrderSheet_().appendRow(row);
      SpreadsheetApp.flush();
      found.sheet.deleteRow(found.rowNumber);
    } else found.sheet.getRange(found.rowNumber,12,1,9).setValues([['waiting_admin',String(p.fileId),'',found.order.created_at,now,found.order.cashback_florcoin_tenths,0,0,1]]);
    pagesEvent_(p.code,'receipt_uploaded',p.actorId,'Чек отправлен в Telegram');
    return {order:{...found.order,status:'waiting_admin',receipt_file_id:String(p.fileId),updated_at:now}};
  });
  if (action==='decision') return pagesLock_(()=>{
    if (!PAGES_ADMINS.includes(String(p.adminId))) throw new Error('forbidden');
    const found=pagesFindOrder_(p.code);
    if(!found) throw new Error('order already processed');
    const approved=p.approved===true;
    if(p.enforceOwner) operatorRequire_('order',p.code,p.adminId);
    if(found.order.status===(approved?'completed':'rejected')) {if(approved) pagesBalance_(found.order.user_id);return {order:found.order,already:true};}
    if(found.order.status!=='waiting_admin') throw new Error('order already processed');
    const reason=approved?'':String(p.reason || '').trim().slice(0,500);
    if (!approved && reason.length<3) throw new Error('reason required');
    const now=new Date().toISOString();
    if(approved) pagesBalance_(found.order.user_id);
    const segment=[approved?'completed':'rejected',found.order.receipt_file_id,safeCell_(reason),found.order.created_at,now,found.order.cashback_florcoin_tenths,approved?1:0,found.order.cashback_revealed,1];
    found.sheet.getRange(found.rowNumber,12,1,9).setValues([segment]);
    if(approved) pagesBalance_(found.order.user_id);
    pagesEvent_(p.code,approved?'completed':'rejected',p.adminId,reason);
    return {order:{...found.order,status:approved?'completed':'rejected',rejection_reason:reason,updated_at:now,cashback_rewarded:approved?1:0}};
  });
  if (action==='reward_seen') return pagesUserLock_(p.actorId,()=>{
    const found=pagesFindOrder_(p.code);
    if (!found || found.order.user_id!==String(p.actorId) || found.order.status!=='completed') throw new Error('order not found');
    if (!found.order.cashback_revealed) found.sheet.getRange(found.rowNumber,19,1,1).setValues([[1]]);
    return {ok:true};
  });
  if (action==='case_status') return pagesLock_(()=>boxStatus_(p.userId));
  if (action==='case_open') return pagesUserLock_(p.user?.id,()=>{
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
    const gift=giftForOpening_(id,p.giftRoll,p.giftPick,rows);
    const units=gift?1000000:boxUnits_(prize.amount),code=boxCode_(openings,rows),created=new Date(now).toISOString();
    const row=[code,id,p.requestId,p.boxId,gift?`GIFT:${gift.id}`:prize.asset,units,method,cost,gift?'gift_inventory':'credited',created];
    if(gift) row.push(gift.reserve,0,'','',0,'',0,GIFT_STARS[gift.id]*10,GIFT_STARS[gift.id],'');
    openings.appendRow(row);
    if(gift) giftBalance_(id,null,[...rows,row]);
    pagesEvent_(code,'case_opened',id,`${p.boxId}: ${prize.amount} ${prize.asset}`);
    const opening=boxOpening_(row);
    const updated={...status,server_now:now,
      next_free_at:method==='free'?now+86400000:status.next_free_at,
      bonus_opens:status.bonus_opens-(method==='referral'?1:0),
      florcoin_balance_tenths:cost>0?pagesBalance_(id):status.florcoin_balance_tenths,
      prize_balances:gift?status.prize_balances:{...status.prize_balances,[prize.asset]:Number(boxAmount_(Math.round(Number(status.prize_balances[prize.asset] || 0)*1000000)+units))},
      inventory:gift?[opening,...status.inventory]:status.inventory,
      history:[opening,...status.history].slice(0,30)};
    return {opening,status:updated};
  });
  if (action==='case_withdraw') return pagesUserLock_(p.userId,()=>{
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
const OPERATOR_HEADERS=['Тип','Код','Администратор','В работе','Обновлено UTC'];
function operatorOwners_() {
  const rows=pagesRows_(pagesSheet_('TinerEX Исполнители',OPERATOR_HEADERS),5);
  return Object.fromEntries(rows.filter(row=>Number(row[3])===1).map(row=>[row[0]+':'+row[1],String(row[2])]));
}
function operatorRequire_(kind,code,adminId) {
  const owner=operatorOwners_()[kind+':'+code];
  if(!owner) throw new Error('Сначала нажмите «Взять в работу».');
  if(owner!==String(adminId)) throw new Error('Заявка уже в работе у другого администратора.');
  return owner;
}
function operatorAction_(action,p) {
  if(!PAGES_ADMINS.includes(String(p.adminId)) || !['order','gift'].includes(p.kind) || !/^\d{6}$/.test(String(p.code))) throw new Error('forbidden');
  if(action==='operator_check') return {owner:operatorRequire_(p.kind,p.code,p.adminId)};
  if(!['operator_claim','operator_release'].includes(action)) throw new Error('unknown operator action');
  return pagesLock_(()=>{
    if(action==='operator_release' && p.kind==='gift' && starsGiftBusy_(p.code)) throw new Error('Отправка уже началась или требует проверки.');
    const active=p.kind==='order'?pagesFindOrder_(p.code)?.order.status==='waiting_admin':pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length).some(row=>String(row[0])===String(p.code) && row[8]==='gift_pending');
    if(!active) throw new Error('Заявка уже обработана или не найдена.');
    const sheet=pagesSheet_('TinerEX Исполнители',OPERATOR_HEADERS),rows=pagesRows_(sheet,5);
    const index=rows.findIndex(row=>row[0]===p.kind && String(row[1])===String(p.code));
    const row=rows[index],owner=row && Number(row[3])===1?String(row[2]):'';
    if(owner && owner!==String(p.adminId)) throw new Error('Заявка уже в работе у другого администратора.');
    if(action==='operator_release' && !owner) throw new Error('Заявка не закреплена за вами.');
    const next=[p.kind,String(p.code),String(p.adminId),action==='operator_claim'?1:0,new Date().toISOString()];
    if(index<0) sheet.appendRow(next);else sheet.getRange(index+2,1,1,5).setValues([next]);
    return {owner:action==='operator_claim'?String(p.adminId):''};
  });
}

// A business write sets its notification flag in the same row write. Recovery can
// then enqueue each recipient independently after any interrupted request.
const NOTIFY_HEADERS=['ID','Telegram ID','Метод','Запрос','Статус','Повтор после','Lease','Lease до','Попытки'];
function notifyRecover_(sheet,rows) {
  const known=new Set(rows.map(row=>String(row[0])));
  const enqueue=(key,chat,method,body)=>{
    const id=key+':'+chat;if(known.has(id)) return;
    const row=[id,String(chat),method,JSON.stringify({...body,chat_id:String(chat)}),'pending',0,'',0,0];
    sheet.appendRow(row);rows.push(row);known.add(id);
  };
  const sends=pagesRows_(pagesSheet_('TinerEX Отправки подарков',STARS_SEND_HEADERS),STARS_SEND_HEADERS.length);
  for(const row of sends) if(row[1]==='automatic' && ['waiting','failed','uncertain'].includes(row[3])) {
    const message='Автовывод подарка #'+row[0]+': '+(row[3]==='waiting'?'ожидает отправки':row[3]==='uncertain'?'результат требует проверки — НЕ отправляйте повторно':'Telegram отклонил отправку')+'. '+String(row[10]||'').replace(/^'/,'');
    for(const admin of PAGES_ADMINS)enqueue('gift-auto:'+row[0]+':'+row[3],admin,'sendMessage',{text:message});
  }
  const orders=pagesOrderSheet_(),orderRows=pagesRows_(orders,PAGES_ORDERS.length);
  for(let i=0;i<orderRows.length;i++) {
    const row=orderRows[i];if(Number(row[19])!==1) continue;
    const order=pagesOrder_(row),key='order:'+order.id+':'+order.status;
    if(order.status==='waiting_admin' && order.receipt_file_id) {
      const caption=`Заявка #${order.id}\nКлиент: ${order.username?'@'+order.username:order.first_name} · ID ${order.user_id}\nТовар: ${order.crypto_amount} ${order.asset} · ${order.network}\nСумма: ${order.uah_amount} UAH\nПолучатель: ${order.recipient}\nЧек прикреплён. Проверьте оплату перед выдачей.`;
      for(const admin of PAGES_ADMINS) enqueue(key,admin,'sendPhoto',{photo:order.receipt_file_id,caption,reply_markup:{inline_keyboard:[[{text:'Взять в работу',callback_data:'take:o:'+order.id}]]}});
      enqueue(key,order.user_id,'sendMessage',{text:`Ваша заявка #${order.id} на рассмотрении. Ожидайте ответа в течение 5 минут.`});
    } else if(['completed','rejected'].includes(order.status)) {
      const text=order.status==='completed'?`Заявка #${order.id} одобрена. Статус обновлён в TinerEX.`:`Заявка #${order.id} отклонена. Причина: ${order.rejection_reason}`;
      for(const chat of new Set([order.user_id,...PAGES_ADMINS])) enqueue(key,chat,'sendMessage',{text});
    }
    orders.getRange(i+2,20).setValue(0);
  }
  const openings=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),openingRows=pagesRows_(openings,BOX_OPENINGS.length);
  for(let i=0;i<openingRows.length;i++) {
    const row=openingRows[i];if(Number(row[16])!==1 || String(row[4]).indexOf('GIFT:')!==0) continue;
    const name=SURPRISE_GIFTS[String(row[4]).slice(5)],code=String(row[0]),key='gift:'+code+':'+row[8];
    if(row[8]==='gift_pending') {
      enqueue(key,row[1],'sendMessage',{text:`🎁 Отправляем подарок «${name}» в Telegram. Если отправка задержится, подарок останется в очереди — повторно запрашивать вывод не нужно.`});
    } else if(row[8]==='gift_rejected') {
      const text=`Подарок #${code} отменён. Причина: ${String(row[15] || '').replace(/^'/,'')}. Бонусные накопления сохранены.`;
      for(const chat of new Set([String(row[1]),...PAGES_ADMINS])) enqueue(key,chat,'sendMessage',{text});
    }
    openings.getRange(i+2,17).setValue(0);
  }
}
function notifyAction_(action,p) {
  return pagesLock_(()=>{
    const sheet=pagesSheet_('TinerEX Уведомления',NOTIFY_HEADERS),rows=pagesRows_(sheet,NOTIFY_HEADERS.length),now=Date.now();
    if(action==='notify_claim') {
      notifyRecover_(sheet,rows);
      const items=[];
      for(let i=0;i<rows.length && items.length<10;i++) {
        const row=rows[i];
        if(/^gift:\d{6}:gift_delivered:/.test(String(row[0])) && ['pending','sending'].includes(row[4])) {
          sheet.getRange(i+2,5,1,4).setValues([['suppressed',0,'',0]]);continue;
        }
        if(!['pending','sending'].includes(row[4]) || Number(row[5])>now || (row[4]==='sending' && Number(row[7])>now)) continue;
        const lease=Utilities.getUuid();row[4]='sending';row[6]=lease;row[7]=now+120000;row[8]=Number(row[8]||0)+1;
        sheet.getRange(i+2,5,1,5).setValues([row.slice(4,9)]);
        items.push({id:String(row[0]),method:row[2],body:JSON.parse(row[3]),lease});
      }
      return {items};
    }
    if(action==='notify_settle') {
      const index=rows.findIndex(row=>String(row[0])===String(p.id));
      if(index<0) throw new Error('notification missing');
      const row=rows[index];
      if(row[4]!=='sending' || row[6]!==p.lease) return {stale:true};
      if(!['sent','failed','pending'].includes(p.status)) throw new Error('invalid notification status');
      row[4]=p.status;row[5]=p.status==='pending'?Math.max(now+1000,Number(p.retryAt)||now+60000):0;row[6]='';row[7]=0;
      sheet.getRange(index+2,5,1,4).setValues([row.slice(4,8)]);
      return {ok:true};
    }
    throw new Error('unknown notification action');
  });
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

const TELEGRAM_GIFT_IDS={"rocket":"5170564780938756245","cake":"5170144170496491616","champagne":"6028601630662853006","bear":"5170233102089322756","diamond":"5170521118301225164","heart":"5170145012310081615","ring":"5170690322832818290","rose":"5168103777563050263","giftbox":"5170250947678437525","bouquet":"5170314324215857265","cup":"5168043875654172773"};

const STARS_TOPUP_HEADERS=['ID','Владелец','Payload','Stars','Создан UTC ms','Статус','Precheckout ID','Telegram charge ID','Оплачен UTC'];
const STARS_SEND_HEADERS=['Код','Администратор','Токен','Статус','Telegram ID','Gift ID','Stars','Учтено по тарифу коп.','Создан UTC ms','Обновлен UTC','Ошибка','Повтор после UTC ms'];
function starsGiftRow_(code) {
  const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length),index=rows.findIndex(r=>String(r[0])===String(code)&&String(r[4]).indexOf('GIFT:')===0);
  if(index<0) throw new Error('Подарок не найден.');
  return {sheet,rows,index,row:rows[index]};
}
function starsSendRecord_(code) {
  const sheet=pagesSheet_('TinerEX Отправки подарков',STARS_SEND_HEADERS),rows=pagesRows_(sheet,STARS_SEND_HEADERS.length),index=rows.findIndex(r=>String(r[0])===String(code));
  return {sheet,rows,index,row:rows[index]};
}
function starsGiftBusy_(code) {
  return ['sending','uncertain','sent'].includes(starsSendRecord_(code).row?.[3]);
}
// Signed Worker actions only; the caller holds the shared script lock.
function starsAutoAction_(action,p) {
  const sendSheet=pagesSheet_('TinerEX Отправки подарков',STARS_SEND_HEADERS),sendRows=pagesRows_(sendSheet,STARS_SEND_HEADERS.length),owners=operatorOwners_();
  // Single owner-authorized production smoke test. It never credits or spends
  // customer funds; the immutable request key prevents another test gift.
  if(action==='stars_auto_owner_test'||action==='stars_auto_owner_inventory_test') {
    if(String(p.actorId)!=='6088315974')throw new Error('Нет доступа');
    const inventoryTest=action==='stars_auto_owner_inventory_test';
    const sheet=pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),rows=pagesRows_(sheet,BOX_OPENINGS.length),key=inventoryTest?'owner-inventory-gift-test-20261220':'owner-auto-gift-test-20261220';
    const previous=rows.find(row=>row[2]===key);
    if(previous)return {already:true,code:String(previous[0]),status:previous[8]};
    const code=boxCode_(sheet,rows),now=new Date().toISOString();
    const status=inventoryTest?'gift_inventory':'gift_pending';
    sheet.appendRow([code,'6088315974',key,'daily','GIFT:heart',1000000,'owner_test',0,status,now,0,0,'','','','',inventoryTest?0:1,150,15,inventoryTest?'':now]);
    SpreadsheetApp.flush();return {already:false,code,status};
  }
  if(action==='stars_auto_queue') {
    const openings=pagesRows_(pagesSheet_('TinerEX Открытия бокса',BOX_OPENINGS),BOX_OPENINGS.length),items=[];
    for(const row of openings) {
      if(row[8]!=='gift_pending'||!row[19]||owners['gift:'+row[0]])continue;
      const record=sendRows.find(r=>String(r[0])===String(row[0]));
      if(record && record[1]!=='automatic')continue;
      if(record?.[3]==='sending' && Date.now()-Number(record[8])>120000) {
        record[3]='uncertain';record[10]='Обработка прервана после разрешения отправки. Проверьте получение и историю Stars; повтор заблокирован.';
        sendSheet.getRange(sendRows.indexOf(record)+2,1,1,STARS_SEND_HEADERS.length).setValues([record]);continue;
      }
      if(record && !['waiting','sent'].includes(record[3]))continue;
      if(Number(record?.[11]||0)>Date.now())continue;
      items.push({code:String(row[0]),actorId:String(row[1])});if(items.length>=5)break;
    }
    return {items};
  }
  if(!/^\d{6}$/.test(String(p.code)))throw new Error('Подарок не найден.');
  const gift=starsGiftRow_(p.code),record=starsSendRecord_(p.code),row=record.row;
  if(p.actorId && String(p.actorId)!==String(gift.row[1]))throw new Error('Нет доступа');
  if(row?.[1]==='automatic' && row[3]==='sent')return {canSend:false,state:'sent',token:row[2]};
  if(gift.row[8]!=='gift_pending'||!gift.row[19]||owners['gift:'+p.code]||(row&&row[1]!=='automatic'))return {canSend:false,state:'blocked'};
  if(row && row[3]!=='waiting')return {canSend:false,state:row[3]};
  const giftId=String(gift.row[4]).slice(5),stars=GIFT_STARS[giftId],telegramId=TELEGRAM_GIFT_IDS[giftId];
  if(!telegramId||!stars||Number(gift.row[18])!==stars)throw new Error('Неверная стоимость подарка.');
  if(action==='stars_auto_info')return {ready:true,user_id:String(gift.row[1]),name:SURPRISE_GIFTS[giftId],stars,telegram_gift_id:telegramId};
  const position=record.index<0?record.sheet.getLastRow()+1:record.index+2;
  if(action==='stars_auto_defer') {
    const next=[String(p.code),'automatic','','waiting',String(gift.row[1]),telegramId,stars,Number(gift.row[10]),Date.now(),new Date().toISOString(),safeCell_(String(p.error||'Недостаточно Stars.').slice(0,180)),Date.now()+120000];
    record.sheet.getRange(position,1,1,STARS_SEND_HEADERS.length).setValues([next]);return {waiting:true};
  }
  if(action==='stars_auto_claim') {
    if(!/^[a-f0-9-]{36}$/.test(String(p.token))||p.telegramGiftId!==telegramId||p.stars!==stars)throw new Error('Подарок или цена изменились.');
    const unitCost=Number(pagesSettings_().GIFT_STAR_COST_UAH||'0.9');
    const ownerTest=['owner-auto-gift-test-20261220','owner-inventory-gift-test-20261220'].includes(gift.row[2])&&gift.row[6]==='owner_test'&&String(gift.row[1])==='6088315974'&&giftId==='heart'&&stars===15;
    if(!ownerTest&&(!Number.isFinite(unitCost)||unitCost<=0||Math.ceil(stars*unitCost*100)>Number(gift.row[10])))throw new Error('Расчётная закупка Stars превышает резерв.');
    const next=[String(p.code),'automatic',p.token,'sending',String(gift.row[1]),telegramId,stars,Number(gift.row[10]),Date.now(),new Date().toISOString(),'',0];
    record.sheet.getRange(position,1,1,STARS_SEND_HEADERS.length).setValues([next]);SpreadsheetApp.flush();
    return {canSend:true,user_id:next[4],telegram_gift_id:next[5],stars};
  }
  throw new Error('Неизвестное действие автовывода.');
}
function starsAction_(action,p) {
  return pagesLock_(()=>{
    if(action.indexOf('stars_topup_')===0) {
      if(String(p.actorId)!=='6088315974') throw new Error('Нет доступа');
      if(typeof p.payload!=='string'||!/^topup:\d{1,20}:[A-Za-z0-9_-]{28}$/.test(p.payload)||!Number.isInteger(p.amount)||p.amount<1||p.amount>10000) throw new Error('Неверный счёт Stars.');
      const sheet=pagesSheet_('TinerEX Пополнения Stars',STARS_TOPUP_HEADERS),rows=pagesRows_(sheet,STARS_TOPUP_HEADERS.length),index=rows.findIndex(r=>r[2]===p.payload),row=rows[index];
      if(action==='stars_topup_create') {
        if(String(p.key)!==p.payload.split(':')[1]) throw new Error('Неверный счёт.');
        if(row) {if(Number(row[3])!==p.amount)throw new Error('Счёт уже существует.');return {already:true};}
        sheet.appendRow([String(p.key),'6088315974',p.payload,p.amount,Date.now(),'created','','','']);return {already:false};
      }
      if(!row||String(row[1])!=='6088315974'||Number(row[3])!==p.amount) throw new Error('Счёт не найден.');
      if(action==='stars_topup_check') {
        if(Date.now()-Number(row[4])>3600000||row[5]==='paid'||!p.queryId) throw new Error('Счёт уже оплачен или устарел.');
        if(row[5]==='approved'&&row[6]!==p.queryId) throw new Error('Оплата уже обрабатывается.');
        sheet.getRange(index+2,6,1,2).setValues([['approved',String(p.queryId)]]);return {ok:true};
      }
      if(action==='stars_topup_paid') {
        const charge=String(p.chargeId||'');if(!charge||charge.length>256)throw new Error('Нет ID оплаты.');
        const other=rows.find(r=>r[7]===charge);if(other&&other[2]!==p.payload)throw new Error('Оплата уже учтена.');
        if(row[5]==='paid'){if(row[7]!==charge)throw new Error('Другая оплата этого счёта требует проверки.');return {already:true};}
        if(row[5]!=='approved')throw new Error('Оплата не подтверждена.');
        sheet.getRange(index+2,6,1,4).setValues([['paid',row[6],charge,new Date().toISOString()]]);return {already:false};
      }
      throw new Error('Неизвестное действие Stars.');
    }
    if(action==='stars_rate') {
      if(String(p.actorId)!=='6088315974'||!/^\d+(?:\.\d{1,4})?$/.test(String(p.value))||!(Number(p.value)>0)||Number(p.value)>10000)throw new Error('Укажите стоимость одной Stars в UAH, например /gift_rate 0.9');
      boxSettingWrite_('GIFT_STAR_COST_UAH',String(p.value));return {value:Number(p.value)};
    }
    const automatic=action==='stars_auto_settle';
    if(action.indexOf('stars_auto_')===0 && !automatic)return starsAutoAction_(action,p);
    if(automatic){action='stars_gift_settle';p={...p,adminId:'automatic'};}
    if((!automatic&&!PAGES_ADMINS.includes(String(p.adminId)))||!/^\d{6}$/.test(String(p.code)))throw new Error('Нет доступа');
    const gift=starsGiftRow_(p.code),record=starsSendRecord_(p.code);
    if(!automatic)operatorRequire_('gift',p.code,p.adminId);
    const giftId=String(gift.row[4]).slice(5),stars=GIFT_STARS[giftId],telegramId=TELEGRAM_GIFT_IDS[giftId];
    if(action==='stars_gift_info'||action==='stars_gift_prepare') {
      if(gift.row[8]!=='gift_pending'||starsGiftBusy_(p.code))throw new Error('Подарок уже отправляется, отправлен или требует проверки.');
      const user=pagesRows_(pagesSheet_('TinerEX Пользователи',PAGES_USERS),PAGES_USERS.length).find(r=>String(r[0])===String(gift.row[1]));
      if(action==='stars_gift_info')return {user_id:String(gift.row[1]),username:String(user?.[1]||'').replace(/^'/,''),name:SURPRISE_GIFTS[giftId],stars,telegram_gift_id:telegramId,reserve_kopecks:Number(gift.row[10])};
      if(!/^[a-f0-9-]{36}$/.test(String(p.token))||p.telegramGiftId!==telegramId||p.stars!==stars)throw new Error('Подарок или его цена изменились.');
      const settings=pagesSettings_(),unitCost=Number(settings.GIFT_STAR_COST_UAH||'0.9');
      if(!Number.isFinite(unitCost)||unitCost<=0||Math.ceil(stars*unitCost*100)>Number(gift.row[10]))throw new Error('Расчётная закупка Stars превышает резерв. Проверьте общую настройку стоимости Stars.');
      const next=[String(p.code),String(p.adminId),p.token,'prepared',String(gift.row[1]),telegramId,stars,Number(gift.row[10]),Date.now(),new Date().toISOString(),'',0];
      record.sheet.getRange(record.index<0?record.sheet.getLastRow()+1:record.index+2,1,1,STARS_SEND_HEADERS.length).setValues([next]);return {cost_kopecks:next[7]};
    }
    const row=record.row;
    if(!row||row[2]!==p.token||String(row[1])!==String(p.adminId))throw new Error('Подтверждение устарело или принадлежит другому администратору.');
    if(action==='stars_gift_cancel') {
      if(row[3]!=='prepared')throw new Error('Отправка уже началась. Отменять её нельзя.');
      record.sheet.getRange(record.index+2,4).setValue('cancelled');return {ok:true};
    }
    if(action==='stars_gift_claim') {
      if(['sending','uncertain','sent'].includes(row[3]))return {canSend:false,state:row[3]};
      if(row[3]!=='prepared'||Date.now()-Number(row[8])>300000||gift.row[8]!=='gift_pending')throw new Error('Подтверждение устарело. Подготовьте отправку заново.');
      if(row[4]!==String(gift.row[1])||row[5]!==telegramId||Number(row[6])!==stars)throw new Error('Подарок изменился.');
      record.sheet.getRange(record.index+2,4).setValue('sending');SpreadsheetApp.flush();
      return {canSend:true,user_id:row[4],telegram_gift_id:row[5],stars:Number(row[6])};
    }
    if(action==='stars_gift_settle') {
      if(!['sent','failed','uncertain',...(automatic?['waiting']:[])].includes(p.outcome))throw new Error('Неверный результат.');
      if(row[3]==='sent'&&p.outcome!=='sent')throw new Error('Подарок уже отправлен.');
      if(row[3]!=='sending'&&!(row[3]==='sent'&&p.outcome==='sent'))throw new Error('Отправка уже обработана или требует проверки.');
      row[3]=p.outcome;row[9]=new Date().toISOString();row[10]=safeCell_(String(p.error||'').slice(0,180));row[11]=p.outcome==='waiting'?Date.now()+120000:0;
      record.sheet.getRange(record.index+2,1,1,STARS_SEND_HEADERS.length).setValues([row]);SpreadsheetApp.flush();
      if(p.outcome==='sent') {
        if(gift.row[8]!=='gift_pending'&&gift.row[8]!=='gift_delivered')throw new Error('Нужно проверить учёт отправленного подарка.');
        if(gift.row[8]!=='gift_delivered') {
          gift.row[8]='gift_delivered';gift.row[11]=Number(row[7]);gift.row[12]=row[9];gift.row[13]=String(p.adminId);gift.row[16]=1;
          gift.sheet.getRange(gift.index+2,9,1,9).setValues([gift.row.slice(8,17)]);
        }
        giftBalance_(gift.row[1]);
      }
      return {ok:true};
    }
    throw new Error('Неизвестное действие Stars.');
  });
}
