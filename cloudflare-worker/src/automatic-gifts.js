// Client confirmation is persisted before this task is scheduled. Telegram sends
// require a durable, single-use claim; a missing/ambiguous response never retries.
import {runApprovedGiftCompensations} from './gift-compensation.js';
export async function sendAutomaticGift(env,{sheet,bot},code,actorId) {
  const info=await sheet(env,'stars_auto_info',{code,actorId});
  if(info.state==='sent') {
    await sheet(env,'stars_auto_settle',{code,token:info.token,outcome:'sent'});
    await notify(env,{sheet,bot});return;
  }
  if(!info.ready)return;
  let actual;
  try {
    const balance=await bot(env,'getMyStarBalance',{});
    if(balance.amount<info.stars)throw Error(`Недостаточно Stars: требуется ${info.stars}, на балансе ${balance.amount}. Пополните через /topup.`);
    const available=await bot(env,'getAvailableGifts',{});
    actual=available.gifts?.find(g=>g.id===info.telegram_gift_id);
    if(!actual)throw Error('Подарок временно недоступен в Telegram.');
    if(actual.star_count!==info.stars)throw Error('Данные подарка не совпали с заявкой. Нужна проверка администратора.');
  } catch(error) {
    await sheet(env,'stars_auto_defer',{code,actorId,error:String(error.message).slice(0,180)});
    await notify(env,{sheet,bot});return;
  }
  const token=crypto.randomUUID();
  let claim;
  try {claim=await sheet(env,'stars_auto_claim',{code,actorId,token,telegramGiftId:actual.id,stars:actual.star_count});}
  catch(error) {
    // A timed-out claim may have committed. Defer is allowed only before sending.
    await sheet(env,'stars_auto_defer',{code,actorId,error:String(error.message).slice(0,180)}).catch(()=>{});
    await notify(env,{sheet,bot});return;
  }
  if(!claim.canSend)return;
  let outcome='uncertain',failure='';
  try {
    const result=await bot(env,'sendGift',{user_id:Number(claim.user_id),gift_id:claim.telegram_gift_id,pay_for_upgrade:false,text:'Этот подарок — для тебя!\nСпасибо, что выбираешь Tinerex 💙'});
    if(result!==true)throw Error('Неоднозначный ответ Telegram');
    outcome='sent';
  } catch(error) {
    failure=String(error.message||'Неизвестный результат').slice(0,180);
    outcome=error.telegramRejected?(/(?:STARS_)?BALANCE_TOO_LOW|not enough stars|insufficient (?:stars|funds)/i.test(failure)?'waiting':'failed'):'uncertain';
  }
  await sheet(env,'stars_auto_settle',{code,token,outcome,error:failure});
  await notify(env,{sheet,bot});
}
async function notify(env,{sheet,bot}) {
  const {runNotifications}=await import('./notifications.js');
  await runNotifications(env,{sheet,bot});
}
export async function runAutomaticGifts(env,deps) {
  await runApprovedGiftCompensations(env,deps);
  const {items}=await deps.sheet(env,'stars_auto_queue',{});
  // Sequential processing reduces balance races and Apps Script contention.
  for(const item of items||[]) {
    try {await sendAutomaticGift(env,deps,item.code,item.actorId);}
    catch {console.warn('automatic gift task interrupted');}
  }
}
