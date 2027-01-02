import {createBusinessEngine,BUSINESS_SOURCE_HASH} from './d1-business.generated.js';
import {createBook,MissingCollection} from './d1-book.js';
import {maintenanceError} from './maintenance.js';

const unavailable=message=>Object.assign(new Error(message),{status:503});
const metaSQL='SELECT * FROM d1_meta WHERE id=1';
function checkMeta(meta) {
  if(meta?.import_state!=='verified'||meta.source_hash!==BUSINESS_SOURCE_HASH)throw unavailable('Хранилище D1 ещё не подготовлено или требует проверки версии.');
}
export function d1Enabled(env){
  if(env.DATA_BACKEND&& !['sheets','d1'].includes(env.DATA_BACKEND))throw unavailable('Неизвестное хранилище данных.');
  return env.DATA_BACKEND==='d1';
}
export async function d1Action(env,action,payload={}) {
  if(!env.DB)throw unavailable('Хранилище D1 не подключено.');
  const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
  // Optimistic concurrency covers every touched collection, including balances, leases and outbox.
  for(let attempt=0;attempt<8;attempt++) {
    const [state,catalogResult]=await db.batch([db.prepare(metaSQL),db.prepare('SELECT * FROM d1_collections')]);
    const meta=state.results[0];checkMeta(meta);
    const catalog=new Map(catalogResult.results.map(row=>[row.name,row])),loaded=new Map();
    let transaction,result,restart=false;
    for(let load=0;load<=catalog.size;load++) {
      transaction=createBook(catalog,loaded);
      const engine=createBusinessEngine({
        SpreadsheetApp:{getActiveSpreadsheet:()=>transaction.book,flush(){}},
        LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
        Utilities:{getUuid:()=>crypto.randomUUID()}
      });
      try {result=typeof action==='function'?action(transaction.book,payload):engine.dispatch(action,payload);break;}
      catch(error) {
        if(!(error instanceof MissingCollection)){if(error.message==='MAINTENANCE')throw maintenanceError();throw error;}
        const audit=error.collection==='TinerEX События';
        const [version,rows]=await db.batch([db.prepare(metaSQL),db.prepare('SELECT data FROM d1_records WHERE collection=?'+(audit?' AND position=1':'')+' ORDER BY position').bind(error.collection)]);
        checkMeta(version.results[0]);
        if(version.results[0].revision!==meta.revision){restart=true;break;}
        const values=rows.results.map(row=>JSON.parse(row.data));
        if(audit)values.length=catalog.get(error.collection).row_count;
        loaded.set(error.collection,values);
      }
    }
    if(restart)continue;
    const changes=transaction.changes();
    if(!changes.collections.length&&!changes.records.length)return result;
    const token=crypto.randomUUID(),revision=meta.revision+1;
    const statements=[db.prepare("UPDATE d1_meta SET revision=?,commit_token=? WHERE id=1 AND revision=? AND import_state='verified' AND source_hash=?").bind(revision,token,meta.revision,BUSINESS_SOURCE_HASH)];
    for(const item of changes.collections)statements.push(db.prepare('INSERT INTO d1_collections(name,row_count,hidden) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?) ON CONFLICT(name) DO UPDATE SET row_count=excluded.row_count,hidden=excluded.hidden').bind(item.name,item.row_count,item.hidden,token));
    for(const item of changes.records) {
      if(item.data==='null')statements.push(db.prepare('DELETE FROM d1_records WHERE collection=? AND position=? AND EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(item.collection,item.position,token));
      else statements.push(db.prepare('INSERT INTO d1_records(collection,position,data) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?) ON CONFLICT(collection,position) DO UPDATE SET data=excluded.data').bind(item.collection,item.position,item.data,token));
      statements.push(db.prepare('INSERT INTO d1_reports(revision,collection,position,data) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM d1_meta WHERE commit_token=?)').bind(revision,item.collection,item.position,item.data,token));
    }
    const committed=await db.batch(statements);
    if(committed[0].meta.changes===1)return result;
  }
  throw unavailable('Данные сейчас обновляются. Повторите запрос с тем же номером операции.');
}

// Reports are never awaited by purchase requests. Duplicate delivery is safe at the receiver.
export async function runD1Reports(env,send) {
  if(!d1Enabled(env))return;
  if(!env.DB)throw unavailable('Хранилище D1 не подключено.');
  const meta=await env.DB.prepare(metaSQL).first();checkMeta(meta);
  const pending=await env.DB.prepare('SELECT id,revision,collection,position,data FROM d1_reports WHERE delivered_at IS NULL ORDER BY id LIMIT 10').all();
  const items=[];
  for(const row of pending.results) {
    const next={...row,data:JSON.parse(row.data)};
    // Signed transport escapes non-ASCII; reserve envelope space below the existing 30 KB limit.
    if(JSON.stringify({snapshotId:meta.snapshot_id,items:[...items,next]}).replace(/[^\x00-\x7f]/g,'\\u0000').length>24000)break;
    items.push(next);
  }
  if(!items.length){if(pending.results.length)throw new Error('Report row exceeds transport limit');return;}
  const receipt=await send(env,'d1_report',{snapshotId:meta.snapshot_id,items});
  if(receipt?.snapshotId!==meta.snapshot_id||!Array.isArray(receipt.ids)||receipt.ids.length!==items.length||items.some((row,i)=>receipt.ids[i]!==row.id))throw new Error('Invalid report acknowledgement');
  await env.DB.batch(items.map(row=>env.DB.prepare('UPDATE d1_reports SET delivered_at=? WHERE id=? AND delivered_at IS NULL').bind(new Date().toISOString(),row.id)));
}

