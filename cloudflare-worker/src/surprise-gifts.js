export function randomBelow(max) {
  const limit=Math.floor(0x100000000/max)*max;
  const bytes=new Uint32Array(1);
  do {crypto.getRandomValues(bytes);} while(bytes[0]>=limit);
  return bytes[0]%max;
}
export async function runGiftNotifications(env,{sheet,bot},code) {
  const admins=String(env.ADMIN_IDS || '').split(',').map(id=>id.trim()).filter(Boolean);
  if(!admins.length) return;
  const {claims}=await sheet(env,'gift_notify_claim',{adminId:admins[0],...(code?{code}:{})});
  for(const claim of claims) {
    const deliveries=await Promise.allSettled(admins.map(chat_id=>bot(env,'sendMessage',{chat_id,text:`🎁 Подарок #${claim.id}\nКлиент Telegram ID: ${claim.user_id}\nОтправить: ${claim.name}\nЗарезервировано: ${(claim.reserve_kopecks/100).toFixed(2)} UAH.\nПроверьте полную стоимость с комиссиями до отправки. Она не должна превышать резерв.`,reply_markup:{inline_keyboard:[[{text:'✅ Отправлен',callback_data:`gift:done:${claim.id}`},{text:'❌ Отменить',callback_data:`gift:no:${claim.id}`}]]}})));
    await sheet(env,'gift_notify_settle',{adminId:admins[0],code:claim.id,sent:deliveries.some(result=>result.status==='fulfilled')});
  }
}
