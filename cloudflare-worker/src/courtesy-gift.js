// One-off owner-approved courtesy gifts. A durable claim prevents duplicate sends.
export async function runCourtesyGift(env,bot) {
  if(env.DATA_BACKEND!=='d1'||!env.DB||!env.COURTESY_GIFT)return;
  const gift=JSON.parse(env.COURTESY_GIFT);
  if(gift.key!=='birthday-2026-12-26-733221695'||gift.user_id!=='733221695'||gift.gift_id!=='5868290979907241513'||gift.stars!==50||gift.approved!==true)throw Error('Unexpected courtesy gift approval');
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const prior=await db.prepare('SELECT status FROM courtesy_gift_sends WHERE gift_key=?').bind(gift.key).first();
  if(prior)return;
  const [balance,catalog]=await Promise.all([bot(env,'getMyStarBalance',{}),bot(env,'getAvailableGifts',{})]);
  if(!Number.isFinite(balance.amount)||balance.amount<gift.stars)return;
  const available=catalog.gifts?.find(item=>String(item.id)===gift.gift_id);
  if(available?.star_count!==gift.stars)return;
  const now=new Date().toISOString();
  const claimed=await db.prepare("INSERT INTO courtesy_gift_sends(gift_key,user_id,gift_id,stars,status,created_at,updated_at) VALUES(?,?,?,?,'sending',?,?) ON CONFLICT(gift_key) DO NOTHING").bind(gift.key,gift.user_id,gift.gift_id,gift.stars,now,now).run();
  if(claimed.meta.changes!==1)return;
  let status='uncertain',error='';
  try {
    const result=await bot(env,'sendGift',{user_id:Number(gift.user_id),gift_id:gift.gift_id,pay_for_upgrade:false,text:'Небольшой подарок от TinerEX 🎁\nСпасибо, что были с нами в особенный день!'});
    if(result!==true)throw Error('Uncertain Telegram gift result');
    status='sent';
  }catch(cause){status=cause.telegramRejected?'failed':'uncertain';error=String(cause.message||'Unknown result').slice(0,180);}
  await db.prepare('UPDATE courtesy_gift_sends SET status=?,error=?,updated_at=? WHERE gift_key=? AND status=?').bind(status,error,new Date().toISOString(),gift.key,'sending').run();
}
