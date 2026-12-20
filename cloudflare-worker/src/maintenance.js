export const MAINTENANCE_KEY='maintenance';
export function maintenanceError() {
  return Object.assign(new Error('Скоро вернёмся 💙'),{status:503,code:'MAINTENANCE'});
}
export async function maintenanceEnabled(env) {
  if(!env.RUNTIME_STATE)throw Object.assign(new Error('Сервис временно недоступен.'),{status:503});
  const value=await env.RUNTIME_STATE.get(MAINTENANCE_KEY,'json');
  if(value==null)return false;
  if(typeof value.enabled!=='boolean')throw Object.assign(new Error('Сервис временно недоступен.'),{status:503});
  return value.enabled;
}
export async function setMaintenance(env,adminId,enabled,sheet) {
  if(typeof enabled!=='boolean')throw new Error('Укажите состояние технических работ.');
  if(!env.RUNTIME_STATE)throw Object.assign(new Error('Сервис временно недоступен.'),{status:503});
  // The transaction guard is committed first. Edge propagation can never allow
  // a customer mutation after the authoritative setting has been enabled.
  const result=await sheet(env,'maintenance_set',{adminId,enabled});
  await env.RUNTIME_STATE.put(MAINTENANCE_KEY,JSON.stringify({enabled:result.enabled,updatedAt:result.updatedAt}));
  return {maintenance:result.enabled};
}
