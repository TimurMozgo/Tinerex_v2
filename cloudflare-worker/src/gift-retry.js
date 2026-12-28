import {BUSINESS_SOURCE_HASH} from './d1-business.generated.js';

const OPENINGS='TinerEX Открытия бокса',SENDS='TinerEX Отправки подарков',OWNERS='TinerEX Исполнители';
const HEART={gift_id:'heart',telegram_id:'5170145012310081615',stars:15};
function authorize(env,adminId) {
  if(!String(env.ADMIN_IDS||'').split(',').map(s=>s.trim()).includes(String(adminId)))throw Error('Нет доступа к админке.');
  if(env.DATA_BACKEND!=='d1'||!env.DB)throw Error('Повторная проверка доступна для хранилища D1.');
}
async function snapshot(env) {
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const result=await db.batch([db.prepare('SELECT * FROM d1_meta WHERE id=1'),db.prepare('SELECT collection,position,data FROM d1_records WHERE collection IN (?,?,?) AND position>1 ORDER BY position').bind(OPENINGS,SENDS,OWNERS)]);
  const meta=result[0].results[0];
  if(meta?.import_state!=='verified'||meta.source_hash!==BUSINESS_SOURCE_HASH)throw Error('Хранилище D1 требует проверки версии.');
  const rows=result[1].results.map(r=>({...r,row:JSON.parse(r.data)}));
  return {db,meta,rows};
}
function candidates(state) {
  const sends=new Map(state.rows.filter(r=>r.collection===SENDS).map(r=>[String(r.row[0]),r]));
  const owners=new Map(state.rows.filter(r=>r.collection===OWNERS&&r.row[0]==='gift'&&Number(r.row[3])===1).map(r=>[String(r.row[1]),String(r.row[2])]));
  return state.rows.filter(r=>r.collection===OPENINGS&&String(r.row[4]).startsWith('GIFT:')).flatMap(opening=>{
    const row=opening.row,code=String(row[0]),send=sends.get(code);
    const restored=row[8]==='gift_inventory'&&send?.row[1]==='automatic'&&send.row[3]==='waiting';
    if(row[8]!=='gift_pending'&&!restored)return [];
    const owner=owners.get(code)||'';
    const safe=(!send||(send.row[1]==='automatic'&&send.row[3]==='waiting'))&&!owner;
    return [{opening,send,id:code,user_id:String(row[1]),gift_id:String(row[4]).slice(5),stars:Number(row[18]),status:row[8],send_status:send?.row[3]||'',last_error:String(send?.row[10]||''),owner,restored,safe}];
  });
}
async function availability(env,bot) {
  const [balance,catalog]=await Promise.all([bot(env,'getMyStarBalance',{}),bot(env,'getAvailableGifts',{})]);
  if(!Number.isFinite(balance.amount)||!Array.isArray(catalog.gifts))throw Error('Не удалось проверить баланс и доступность подарков.');
  return {balance:balance.amount,gifts:catalog.gifts};
}
// Pure inspection: never claims a send, edits a withdrawal or calls sendGift.
export async function inspectGiftRetries(env,{sheet,bot},adminId) {
  authorize(env,adminId);
  const state=await snapshot(env),items=candidates(state);
  let live,error='';
  try {live=await availability(env,bot);}catch(e){error=String(e.message||'Telegram недоступен.');}
  const result=[];
  for(const item of items) {
    let telegramId=item.send?.row[5];
    if(!telegramId&&item.safe&&!item.restored) {
      try {const info=await sheet(env,'stars_auto_info',{code:item.id,actorId:item.user_id});telegramId=info.telegram_gift_id;}catch{}
    }
    const actual=live?.gifts.find(g=>String(g.id)===String(telegramId));
    let reason=error;
    if(!item.safe)reason=item.owner?'Заявка закреплена за администратором. Освободите её перед автоматической отправкой.':'Отправка уже началась или требует ручной проверки. Повтор заблокирован.';
    else if(!reason&&live.balance<item.stars)reason=`Недостаточно Stars: требуется ${item.stars}, на балансе ${live.balance}.`;
    else if(!reason&&!actual)reason='Подарок временно недоступен в Telegram.';
    else if(!reason&&actual.star_count!==item.stars)reason='Данные подарка не совпали с заявкой. Нужна проверка администратора.';
    const heart=live?.gifts.find(g=>String(g.id)===HEART.telegram_id&&g.star_count===HEART.stars);
    const {opening,send,safe,...view}=item;
    result.push({...view,reason,can_retry:safe&&!reason,can_replace_heart:Boolean(safe&&live&&live.balance>=15&&item.stars===15&&item.gift_id!=='heart'&&heart)});
  }
  return {balance:live?.balance??null,error,checked_at:new Date().toISOString(),items:result};
}
// Called only by an authenticated admin's explicit per-gift confirmation.
// It prepares ONE existing withdrawal; the existing single-use sender remains authoritative.
export async function prepareGiftRetry(env,{sheet,bot},adminId,code,input) {
  authorize(env,adminId);
  if(!/^\d{6}$/.test(code)||input?.confirmed!==true||!['original','heart'].includes(input.choice))throw Error('Подтвердите повторную отправку подарка.');
  const live=await availability(env,bot);
  for(let attempt=0;attempt<5;attempt++) {
    const state=await snapshot(env),item=candidates(state).find(x=>x.id===code);
    if(!item||!item.safe)throw Error('Заявка уже обработана, отправляется или закреплена за администратором. Обновите список.');
    if(input.expectedGift!==item.gift_id)throw Error('Подарок изменился. Проверьте заявку заново.');
    let telegramId=item.send?.row[5];
    if(!telegramId){const info=await sheet(env,'stars_auto_info',{code,actorId:item.user_id});telegramId=info.telegram_gift_id;}
    const replace=input.choice==='heart';
    if(replace&&item.stars!==HEART.stars)throw Error('Замена на сердце доступна только для подарка за 15 Stars.');
    const targetId=replace?HEART.telegram_id:String(telegramId);
    if(live.balance<item.stars)throw Error(`Недостаточно Stars: требуется ${item.stars}, на балансе ${live.balance}.`);
    const actual=live.gifts.find(g=>String(g.id)===targetId);
    if(!actual)throw Error('Подарок временно недоступен в Telegram.');
    if(actual.star_count!==item.stars)throw Error('Данные подарка не совпали с заявкой. Нужна проверка администратора.');
    if(!replace&&!item.restored)return {code,actorId:item.user_id};
    const now=new Date().toISOString(),opening=[...item.opening.row];
    if(replace)opening[4]='GIFT:heart';
    opening[8]='gift_pending';opening[19]=now;opening[16]=0;
    // Retain a durable admin/previous-prize audit entry on the existing operation.
    opening[13]=String(adminId);opening[15]=`Повтор по подтверждению администратора ${adminId}; приз ${item.gift_id}${replace?' → heart':''}; ${now}`;
    const changed=[{...item.opening,next:opening}];
    if(replace&&item.send){const send=[...item.send.row];send[5]=targetId;send[9]=now;send[10]='';send[11]=0;changed.push({...item.send,next:send});}
    const token=crypto.randomUUID(),revision=state.meta.revision+1;
    const statements=[state.db.prepare("UPDATE d1_meta SET revision=?,commit_token=? WHERE id=1 AND revision=? AND source_hash=? AND import_state='verified'").bind(revision,token,state.meta.revision,BUSINESS_SOURCE_HASH)];
    for(const r of changed){
      const data=JSON.stringify(r.next);
      statements.push(state.db.prepare('UPDATE d1_records SET data=? WHERE collection=? AND position=? AND EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(data,r.collection,r.position,token));
      statements.push(state.db.prepare('INSERT INTO d1_reports(revision,collection,position,data) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(revision,r.collection,r.position,data,token));
    }
    const result=await state.db.batch(statements);
    if(result[0].meta.changes===1)return {code,actorId:item.user_id};
  }
  throw Error('Заявка сейчас обновляется. Проверьте список ещё раз.');
}
