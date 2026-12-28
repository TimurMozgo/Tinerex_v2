import {BUSINESS_SOURCE_HASH} from './d1-business.generated.js';

// An operator must explicitly configure approval for an existing withdrawal.
// This does not change case prizes or silently upgrade other pending gifts.
export const COMPENSATION_PREFIX='COMPENSATION_APPROVED:';
export const COMPENSATION_BEAR_ID='5868290979907241513';
const OPENINGS='TinerEX Открытия бокса',SENDS='TinerEX Отправки подарков',OWNERS='TinerEX Исполнители';
async function snapshot(env) {
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  const result=await db.batch([db.prepare('SELECT * FROM d1_meta WHERE id=1'),db.prepare('SELECT collection,position,data FROM d1_records WHERE collection IN (?,?,?) AND position>1').bind(OPENINGS,SENDS,OWNERS)]);
  const meta=result[0].results[0];
  if(meta?.import_state!=='verified'||meta.source_hash!==BUSINESS_SOURCE_HASH)throw Error('Compensation requires verified D1 version');
  return {db,meta,records:result[1].results.map(r=>({...r,row:JSON.parse(r.data)}))};
}
function approval(env,record) {
  const row=record.row;
  if(row[8]!=='gift_pending'||!row[19]||row[4]!=='GIFT:bear'||Number(row[18])!==15)return null;
  let a;try{const approvals=JSON.parse(env.GIFT_COMPENSATIONS||'[]');a=approvals.find(x=>x.code===String(row[0]));}catch{return null;}
  if(!a)return null;
  if(a.code!==String(row[0])||a.user_id!==String(row[1])||a.original_gift!=='bear'||a.original_stars!==15||a.gift_id!==COMPENSATION_BEAR_ID||a.stars!==50||a.confirmed!==true||!String(env.ADMIN_IDS||'').split(',').map(x=>x.trim()).includes(a.admin_id))return null;
  return a;
}
async function claim(env,code) {
  const state=await snapshot(env),opening=state.records.find(r=>r.collection===OPENINGS&&String(r.row[0])===code);
  if(!opening)return null;
  const a=approval(env,opening);if(!a)return null;
  if(state.records.some(r=>r.collection===OWNERS&&r.row[0]==='gift'&&String(r.row[1])===code&&Number(r.row[3])===1))return null;
  const send=state.records.find(r=>r.collection===SENDS&&String(r.row[0])===code);
  if(!send||send.row[1]!=='automatic'||send.row[3]!=='waiting'||String(send.row[4])!==a.user_id||Number(send.row[6])!==15)return null;
  const token=crypto.randomUUID(),commit=crypto.randomUUID(),revision=state.meta.revision+1,now=new Date().toISOString();
  const nextSend=[...send.row];nextSend[2]=token;nextSend[3]='sending';nextSend[5]=a.gift_id;nextSend[6]=a.stars;nextSend[8]=Date.now();nextSend[9]=now;nextSend[10]='';nextSend[11]=0;
  const nextOpening=[...opening.row];nextOpening[18]=a.stars;nextOpening[13]=a.admin_id;nextOpening[15]=COMPENSATION_PREFIX+JSON.stringify({...a,claimed_at:now});
  const statements=[state.db.prepare("UPDATE d1_meta SET revision=?,commit_token=? WHERE id=1 AND revision=? AND source_hash=? AND import_state='verified'").bind(revision,commit,state.meta.revision,BUSINESS_SOURCE_HASH)];
  for(const [record,next] of [[send,nextSend],[opening,nextOpening]]) {
    const data=JSON.stringify(next);
    statements.push(state.db.prepare('UPDATE d1_records SET data=? WHERE collection=? AND position=? AND EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(data,record.collection,record.position,commit));
    statements.push(state.db.prepare('INSERT INTO d1_reports(revision,collection,position,data) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(revision,record.collection,record.position,data,commit));
  }
  const result=await state.db.batch(statements);
  return result[0].meta.changes===1?{...a,token}:null;
}
export async function runApprovedGiftCompensations(env,{sheet,bot}) {
  if(env.DATA_BACKEND!=='d1'||!env.DB)return;
  const state=await snapshot(env);
  const items=state.records.filter(r=>r.collection===OPENINGS).map(r=>approval(env,r)).filter(Boolean);
  for(const a of items) {
    // Check actual bot balance and catalog before acquiring a durable single-use claim.
    const balance=await bot(env,'getMyStarBalance',{}),catalog=await bot(env,'getAvailableGifts',{});
    const gift=catalog.gifts?.find(g=>String(g.id)===a.gift_id);
    if(!Number.isFinite(balance.amount)||balance.amount<a.stars||gift?.star_count!==a.stars)continue;
    const locked=await claim(env,a.code);if(!locked)continue;
    let outcome='uncertain',failure='';
    try {
      const result=await bot(env,'sendGift',{user_id:Number(locked.user_id),gift_id:locked.gift_id,pay_for_upgrade:false,text:'Этот подарок — для тебя!\nСпасибо, что выбираешь Tinerex 💙'});
      if(result!==true)throw Error('Uncertain Telegram gift result');
      outcome='sent';
    }catch(error){outcome=error.telegramRejected?'failed':'uncertain';failure=String(error.message||'Unknown delivery result').slice(0,180);}
    // Never retry an ambiguous send or a failed settlement. The existing sender
    // reconciles already-sent records and blocks sending/uncertain/failed ones.
    await sheet(env,'stars_auto_settle',{code:locked.code,token:locked.token,outcome,error:failure});
  }
}
