export async function runNotifications(env,{sheet,bot}) {
  const {items}=await sheet(env,'notify_claim',{});
  await Promise.all((items || []).map(async item=>{
    let status='pending',delay=60000;
    try {await bot(env,item.method,item.body);status='sent';}
    catch(error) {
      if(/blocked|chat not found|deactivated/i.test(error.message)) status='failed';
      if(/429|Too Many Requests/i.test(error.message))delay=300000;
    }
    await sheet(env,'notify_settle',{id:item.id,lease:item.lease,status,retryAt:Date.now()+delay});
  }));
}
