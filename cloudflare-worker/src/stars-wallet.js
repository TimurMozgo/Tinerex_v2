export const STARS_PAYMENTS_RELEASE='20261220-maintenance1';
export const TOPUP_OWNER='6088315974';
const privateMessage=m=>m?.from && String(m.chat?.id)===String(m.from.id);
const admins=env=>new Set(String(env.ADMIN_IDS||'').split(',').map(x=>x.trim()));
const say=(env,bot,id,text,extra={})=>bot(env,'sendMessage',{chat_id:id,text,...extra});

// All amounts and recipients come from the durable spreadsheet record.
export async function starsWalletWebhook(update,env,{sheet,bot,sign,notify}) {
  const checkout=update.pre_checkout_query;
  if(checkout) {
    let ok=false;
    try {
      if(String(checkout.from?.id)===TOPUP_OWNER && checkout.currency==='XTR') {
        await sheet(env,'stars_topup_check',{actorId:TOPUP_OWNER,payload:checkout.invoice_payload,amount:checkout.total_amount,queryId:checkout.id});
        ok=true;
      }
    } catch {}
    await bot(env,'answerPreCheckoutQuery',{pre_checkout_query_id:checkout.id,ok,...(!ok?{error_message:'Счёт недоступен или уже оплачен. Создайте новый через /topup.'}:{})});
    return true;
  }
  const message=update.message;
  if(privateMessage(message) && message.successful_payment) {
    const payment=message.successful_payment;
    if(String(message.from.id)!==TOPUP_OWNER || payment.currency!=='XTR') return true;
    const result=await sheet(env,'stars_topup_paid',{actorId:TOPUP_OWNER,payload:payment.invoice_payload,amount:payment.total_amount,chargeId:payment.telegram_payment_charge_id});
    if(!result.already) await say(env,bot,TOPUP_OWNER,`Получено ${payment.total_amount} Stars на баланс бота. Tinerex за это пополнение не начисляются.`);
    return true;
  }
  const text=String(message?.text||'').trim();
  if(privateMessage(message) && /^\/gift_rate(?:@\w+)?(?:\s|$)/.test(text)) {
    const id=String(message.from.id);
    if(id!==TOPUP_OWNER){await say(env,bot,id,'Команда доступна только владельцу.');return true;}
    try {const value=text.split(/\s+/)[1]?.replace(',','.');const r=await sheet(env,'stars_rate',{actorId:id,value});await say(env,bot,id,'Расчётная закупка одной Stars: '+r.value+' UAH. Резерв клиенту списывается по фиксированному тарифу.');}catch(error){await say(env,bot,id,error.message);}return true;
  }
  if(privateMessage(message) && /^\/topup(?:@\w+)?(?:\s|$)/.test(text)) {
    const id=String(message.from.id);
    if(id!==TOPUP_OWNER) {await say(env,bot,id,'Команда доступна только владельцу.');return true;}
    const match=/^\/topup(?:@\w+)?\s+([1-9]\d{0,4})$/.exec(text);
    if(!match || Number(match[1])>10000) {
      const balance=await bot(env,'getMyStarBalance',{});
      await say(env,bot,id,`Баланс бота: ${balance.amount} Stars.\nПополнение: /topup 15\nДопустимо от 1 до 10000 Stars. Оплата подтверждается вами в Telegram.`);return true;
    }
    const amount=Number(match[1]),key=String(update.update_id||message.message_id);
    const payload='topup:'+key+':'+(await sign(`topup:${id}:${key}:${amount}`)).slice(0,28);
    const hook=await bot(env,'getWebhookInfo',{});
    if(!hook.url)throw new Error('Webhook бота не подключён.');
    if(!hook.allowed_updates?.includes('pre_checkout_query'))await bot(env,'setWebhook',{url:hook.url,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:[...new Set([...(hook.allowed_updates||[]),'message','callback_query','pre_checkout_query'])],drop_pending_updates:false});
    await sheet(env,'stars_topup_create',{actorId:id,key,payload,amount});
    await bot(env,'sendInvoice',{chat_id:id,title:'Пополнение Stars бота TinerEX',description:`Пополнение рабочего баланса бота на ${amount} Stars. Доступно только владельцу. Это не покупка Tinerex.`,payload,provider_token:'',currency:'XTR',prices:[{label:'Stars бота',amount}],start_parameter:'owner-topup'});
    return true;
  }
  const legacyReply=/^Стоимость подарка #(\d{6})/.exec(message?.reply_to_message?.text||'');
  if(privateMessage(message) && legacyReply && admins(env).has(String(message.from.id))) {
    await say(env,bot,String(message.from.id),'Расходы вручную вводить больше не нужно. Подготовьте отправку кнопкой ниже.',{reply_markup:{inline_keyboard:[[{text:'Отправить подарок',callback_data:'sg:ask:'+legacyReply[1]}]]}});return true;
  }
  const callback=update.callback_query;
  const match=/^sg:(ask|yes|no):(\d{6})(?::([a-f0-9-]{36}))?$/.exec(callback?.data||'') || /^gift:(done):(\d{6})$/.exec(callback?.data||'');
  if(!match) return false;
  const id=String(callback.from?.id||'');
  if(!admins(env).has(id) || String(callback.message?.chat?.id)!==id) {
    await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Нет доступа',show_alert:true});return true;
  }
  await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Проверяем заявку…'});
  const code=match[2],token=match[3];
  try {
    if(match[1]==='ask'||match[1]==='done') {
      const info=await sheet(env,'stars_gift_info',{adminId:id,code});
      const gifts=await bot(env,'getAvailableGifts',{}),actual=gifts.gifts?.find(g=>g.id===info.telegram_gift_id);
      if(!actual||actual.star_count!==info.stars)throw new Error('Подарок недоступен или его цена изменилась. Отправка остановлена.');
      const balance=await bot(env,'getMyStarBalance',{});
      if(balance.amount<info.stars)throw new Error('На балансе бота недостаточно Stars: нужно '+info.stars+', доступно '+balance.amount+'.');
      const token=crypto.randomUUID();
      await sheet(env,'stars_gift_prepare',{adminId:id,code,token,telegramGiftId:actual.id,stars:actual.star_count});
      await say(env,bot,id,'Подтвердить отправку #'+code+'?\nПодарок: '+info.name+'\nПолучатель: '+(info.username?'@'+info.username+' · ':'')+'ID '+info.user_id+'\nСпишется с бота: '+info.stars+' Stars\nРезерв по тарифу: '+(info.reserve_kopecks/100).toFixed(2)+' UAH\nОтправитель: @'+(env.BOT_USERNAME||'Tinerex_bot')+'. Получатель не сможет обменять подарок обратно на Stars.',{reply_markup:{inline_keyboard:[[{text:'Подтвердить отправку',callback_data:'sg:yes:'+code+':'+token},{text:'Оставить заявку',callback_data:'sg:no:'+code+':'+token}]]}});return true;
    }
    if(!token) throw new Error('Кнопка устарела.');
    if(match[1]==='no') {
      await sheet(env,'stars_gift_cancel',{adminId:id,code,token});
      await bot(env,'editMessageReplyMarkup',{chat_id:id,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}});
      await say(env,bot,id,'Отправка отменена. Подарок остаётся в заявке на вывод.');return true;
    }
    const claim=await sheet(env,'stars_gift_claim',{adminId:id,code,token});
    if(!claim.canSend) {
      if(claim.state==='sent') {await sheet(env,'stars_gift_settle',{adminId:id,code,token,outcome:'sent'});await notify();}
      await say(env,bot,id,claim.state==='sent'?'Подарок уже отправлен.': 'Отправка уже начата или требует проверки. Повторный запрос Telegram не отправлен.');return true;
    }
    let outcome='uncertain',failure='';
    try {
      const result=await bot(env,'sendGift',{user_id:Number(claim.user_id),gift_id:claim.telegram_gift_id,pay_for_upgrade:false,text:'Этот подарок — для тебя!\nСпасибо, что выбираешь Tinerex 💙'});
      if(result!==true) throw new Error('Неоднозначный ответ Telegram');
      outcome='sent';
    } catch(error) {outcome=error.telegramRejected?'failed':'uncertain';failure=String(error.message||'Неизвестный результат').slice(0,180);}
    await sheet(env,'stars_gift_settle',{adminId:id,code,token,outcome,error:failure});
    if(outcome==='sent') await notify();
    await bot(env,'editMessageReplyMarkup',{chat_id:id,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[]}}).catch(()=>{});
    await say(env,bot,id,outcome==='sent'?`Подарок #${code} отправлен Telegram и отмечен выданным.`:outcome==='failed'?`Telegram отклонил отправку #${code}. ${failure} Можно подготовить новое подтверждение.`:`Результат отправки #${code} неизвестен. Повторная отправка заблокирована. Проверьте историю Stars бота и получение подарка; вручную не дублируйте отправку.`);
  } catch(error) {await say(env,bot,id,error.message);}
  return true;
}
