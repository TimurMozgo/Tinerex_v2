export async function runCaseReminders(env,sheet) {
  if(env.BOX_ENABLED!=='1') return;
  const batch=await sheet(env,'case_reminder_batch',{});
  const url=new URL(env.FRONTEND_URL);
  url.searchParams.set('screen','box');
  const summary={claimed:(batch.items||[]).length,sent:0,failed:0,uncertain:0,pending:0,skipped:0};
  for(const item of batch.items||[]) {
    const check=await sheet(env,'case_reminder_check',item);
    if(!check.valid) { summary.skipped++; continue; }
    let status='uncertain',retryAt=0,error='';
    try {
      const response=await fetch('https://api.telegram.org/bot'+env.BOT_TOKEN+'/sendMessage',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          chat_id:item.userId,
          text:'🎁 Ваш бесплатный кейс «Сияние» снова доступен!\n\nЗагляните в TinerEX и испытайте удачу.',
          reply_markup:{inline_keyboard:[[{text:'Открыть бесплатный кейс',web_app:{url:url.href}}]]}
        }),
        signal:AbortSignal.timeout(12000)
      });
      const result=await response.json();
      if(result.ok) status='sent';
      else if(result.error_code===429) {
        status='pending';
        retryAt=Date.now()+Math.max(60,result.parameters?.retry_after||60)*1000;
      } else {
        status='failed';
        error=String(result.description||'Telegram error').slice(0,150);
      }
    } catch { error='Результат отправки неизвестен'; }
    await sheet(env,'case_reminder_settle',{...item,status,retryAt,error});
    summary[status]++;
  }
  if(summary.claimed) console.info('case reminder batch',JSON.stringify(summary));
  return summary;
}
