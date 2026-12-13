export const broadcastOwnerId = '6088315974';
export async function broadcastApi(request,env,identity,path,{sheet,bot,isImage}) {
  const adminId=identity.user.id;
  if (String(adminId)!==broadcastOwnerId) throw new Error('Нет доступа к рассылке.');
  if(path==='/api/admin/broadcast/status' && request.method==='GET') return sheet(env,'broadcast_status',{adminId,id:new URL(request.url).searchParams.get('id')||''});
  if(path==='/api/admin/broadcast/test' && request.method==='POST') {
    const form=await request.formData(),text=String(form.get('text')||'').trim(),photo=form.get('photo');
    if(!text || [...text].length>(photo instanceof File && photo.size?1000:4000)) throw new Error('Введите текст: до 1000 символов с картинкой или до 4000 без неё.');
    if(photo instanceof File && photo.size && !await isImage(photo)) throw new Error('Выберите JPG, PNG или WebP до 5 МБ.');
    const keyboard={inline_keyboard:[[{text:'Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}]]};
    let result;
    if(photo instanceof File && photo.size){
      const body=new FormData();body.set('chat_id',String(adminId));body.set('photo',photo);body.set('caption',text);body.set('reply_markup',JSON.stringify(keyboard));
      result=await bot(env,'sendPhoto',body);
    }else result=await bot(env,'sendMessage',{chat_id:adminId,text,reply_markup:keyboard});
    return sheet(env,'broadcast_test',{adminId,id:crypto.randomUUID(),text,photoId:result.photo?.at(-1)?.file_id||''});
  }
  if(path==='/api/admin/broadcast/start' && request.method==='POST') {
    const input=await request.json();
    if(typeof input.id!=='string'||input.confirm!==true) throw new Error('Подтвердите запуск проверенной рассылки.');
    return sheet(env,'broadcast_start',{adminId,id:input.id});
  }
  throw new Error('Маршрут рассылки не найден.');
}
export async function runBroadcast(env,sheet) {
  const job=await sheet(env,'broadcast_batch',{});
  for(const item of job.items||[]) {
    let status='uncertain',retryAt=0,error='';
    try{
      const copy=job.text && typeof job.text==='object' && job.text.kind==='copy';
      const formatted=job.text?.kind==='entities';
      const data={chat_id:item.userId,reply_markup:{inline_keyboard:[[{text:'Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}]]},...(formatted?messageContent(job.text):copy?{from_chat_id:job.text.chatId,message_id:job.text.messageId}:job.photoId?{photo:job.photoId,caption:job.text}:{text:job.text})};
      const response=await fetch('https://api.telegram.org/bot'+env.BOT_TOKEN+'/'+(formatted?(job.text.photoId?'sendPhoto':'sendMessage'):copy?'copyMessage':job.photoId?'sendPhoto':'sendMessage'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
      const result=await response.json();
      if(result.ok) status='sent';
      else if(result.error_code===429){status='pending';retryAt=Date.now()+Math.max(60,result.parameters?.retry_after||60)*1000;}
      else {status='failed';error=String(result.description||'Telegram error').slice(0,150);}
    }catch {error='Ответ Telegram не получен. Проверьте вручную.';}
    await sheet(env,'broadcast_settle',{items:[{...item,status,retryAt,error}]});
  }
}

const broadcastPrompt = 'Рассылка TinerEX: пришлите сообщение';
export async function broadcastWebhook(update,env,{sheet,bot}) {
  const callback=update.callback_query;
  if(callback?.data?.startsWith('bc:')) {
    if(String(callback.from?.id)!==broadcastOwnerId || String(callback.message?.chat?.id)!==broadcastOwnerId) {
      await bot(env,'answerCallbackQuery',{callback_query_id:callback.id,text:'Нет доступа',show_alert:true});
      return true;
    }
    await bot(env,'answerCallbackQuery',{callback_query_id:callback.id});
    const match=/^bc:(start|status):(tg2?_[0-9_]+)$/.exec(callback.data);
    if(!match) return true;
    if(match[1]==='start' && match[2].startsWith('tg_')) {
      await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:'Эта проверка создана до обновления Premium-эмодзи. Создайте новую через /broadcast.'});
      return true;
    }
    try {
      const result=await sheet(env,match[1]==='start'?'broadcast_start':'broadcast_status',{adminId:broadcastOwnerId,id:match[2]});
      if(match[1]==='start') await bot(env,'editMessageReplyMarkup',{chat_id:broadcastOwnerId,message_id:callback.message.message_id,reply_markup:{inline_keyboard:[[{text:'Проверить статус',callback_data:'bc:status:'+match[2]}]]}}).catch(()=>{});
      await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:describeBroadcast(result)});
    } catch(error) {await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:error.message});}
    return true;
  }
  const message=update.message;
  if(!message || String(message.from?.id)!==broadcastOwnerId || String(message.chat?.id)!==broadcastOwnerId) return false;
  const command=String(message.text||'').split(/\s/)[0].split('@')[0];
  if(command==='/start' || command==='/broadcast') {
    await bot(env,'setMyCommands',{scope:{type:'chat',chat_id:broadcastOwnerId},commands:[{command:'start',description:'Открыть TinerEX'},{command:'broadcast',description:'Создать рассылку'},{command:'broadcast_status',description:'Состояние рассылок'},{command:'help',description:'Поддержка'}]}).catch(()=>{});
  }
  if(command==='/broadcast') {
    await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:broadcastPrompt+' ответом на это сообщение.\n\nМожно текст с Premium-эмодзи или одно фото с подписью. Бот пришлёт пробную копию вам. Проверьте её перед отправкой всем. Кнопка «Открыть TinerEX» добавится автоматически.',reply_markup:{force_reply:true,selective:true}});
    return true;
  }
  if(command==='/broadcast_status') {
    const result=await sheet(env,'broadcast_status',{adminId:broadcastOwnerId});
    await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:result.campaigns?.length?result.campaigns.map(describeBroadcast).join('\n\n'):'Рассылок пока нет.'});
    return true;
  }
  if(!message.reply_to_message?.text?.startsWith(broadcastPrompt) || !message.reply_to_message?.from?.is_bot) return false;
  if(message.media_group_id || (!message.text && !message.photo)) {
    await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:'Отправьте одно текстовое сообщение или одно фото с подписью. Альбомы пока не поддерживаются.'});
    return true;
  }
  try {
    const content={kind:'entities',photoId:message.photo?.at(-1)?.file_id||'',text:message.photo?message.caption||'':message.text||'',entities:message.photo?message.caption_entities||[]:message.entities||[],showCaptionAboveMedia:!!message.show_caption_above_media};
    const method=content.photoId?'sendPhoto':'sendMessage';
    const preview=await bot(env,method,{chat_id:broadcastOwnerId,...messageContent(content),reply_markup:{inline_keyboard:[[{text:'Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}]]}});
    const expected=content.entities.filter(entity=>entity.type==='custom_emoji');
    const returned=(content.photoId?preview.caption_entities:preview.entities)||[];
    const preserved=expected.every(entity=>returned.some(other=>other.type==='custom_emoji' && other.custom_emoji_id===entity.custom_emoji_id && other.offset===entity.offset && other.length===entity.length));
    console.info('broadcast emoji check',JSON.stringify({incoming:expected.length,preserved}));
    if(!preserved) throw new Error('Telegram убрал Premium-эмодзи из пробного сообщения. Проверьте, что Premium активен у владельца @Tinerex_bot в BotFather. Рассылка не подготовлена.');
    const id='tg2_'+broadcastOwnerId+'_'+message.message_id;
    await sheet(env,'broadcast_test',{adminId:broadcastOwnerId,id,text:content});
    await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:'Пробная копия выше. Проверьте картинку, текст и эмодзи. Отправить именно эту версию всем пользователям?',reply_markup:{inline_keyboard:[[{text:'Подтвердить рассылку всем',callback_data:'bc:start:'+id}]]}});
  } catch(error) {await bot(env,'sendMessage',{chat_id:broadcastOwnerId,text:'Не удалось подготовить рассылку: '+error.message});}
  return true;
}
function describeBroadcast(job) {
  const names={tested:'Проверено, ожидает запуска',running:'Отправляется',completed:'Завершено'};
  return (names[job.status]||job.status)+'\nПолучателей: '+(job.total||0)+'\nОтправлено: '+(job.sent||0)+'\nОшибок: '+(job.failed||0)+'\nНе подтверждено: '+(job.uncertain||0);
}

function messageContent(content) {
  if(content.photoId) return {photo:content.photoId,caption:content.text,caption_entities:content.entities,show_caption_above_media:content.showCaptionAboveMedia};
  return {text:content.text,entities:content.entities};
}
