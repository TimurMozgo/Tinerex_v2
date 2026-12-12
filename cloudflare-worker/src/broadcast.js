export async function broadcastApi(request,env,identity,path,{sheet,bot,isImage}) {
  const adminId=identity.user.id;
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
      const data={chat_id:item.userId,reply_markup:{inline_keyboard:[[{text:'Открыть TinerEX',web_app:{url:env.FRONTEND_URL}}]]},...(job.photoId?{photo:job.photoId,caption:job.text}:{text:job.text})};
      const response=await fetch('https://api.telegram.org/bot'+env.BOT_TOKEN+'/'+(job.photoId?'sendPhoto':'sendMessage'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
      const result=await response.json();
      if(result.ok) status='sent';
      else if(result.error_code===429){status='pending';retryAt=Date.now()+Math.max(60,result.parameters?.retry_after||60)*1000;}
      else {status='failed';error=String(result.description||'Telegram error').slice(0,150);}
    }catch {error='Ответ Telegram не получен. Проверьте вручную.';}
    await sheet(env,'broadcast_settle',{items:[{...item,status,retryAt,error}]});
  }
}
