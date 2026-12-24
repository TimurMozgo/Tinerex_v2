import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createBook} from '../cloudflare-worker/src/d1-book.js';
import {createBusinessEngine,BUSINESS_SOURCE_HASH} from '../cloudflare-worker/src/d1-business.generated.js';
const sql=value=>"'"+String(value).replace(/'/g,"''")+"'";
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function validateSnapshot(snapshot) {
  if(snapshot.format!=='tinerex-d1-v1'||! /^[0-9a-f-]{36}$/i.test(snapshot.snapshotId)||!Array.isArray(snapshot.collections))throw new Error('Invalid snapshot');
  if(snapshot.integrity?.algorithm!=='SHA-256'||snapshot.integrity.collectionsSHA256!==digest(snapshot.collections))throw new Error('Snapshot integrity mismatch: export is incomplete, modified or lacks its source checksum');
  const names=new Set();
  for(const table of snapshot.collections) {
    if(!/^TinerEX [^\[\]*?:/\\]{1,70}$/.test(table.name)||names.has(table.name)||!Array.isArray(table.rows))throw new Error('Invalid/duplicate collection');
    names.add(table.name);
    for(const row of table.rows) {
      if(!Array.isArray(row)||row.some(v=>v!==null&&!['string','number','boolean'].includes(typeof v))||row.some(v=>typeof v==='number'&&!Number.isFinite(v)))throw new Error('Unsupported cell type');
      if(JSON.stringify(row).replace(/[^\x00-\x7f]/g,'\\u0000').length>20000)throw new Error('Row too large for reports');
    }
  }
  for(const name of ['TinerEX Пользователи','TinerEX Заявки','TinerEX Настройки'])if(!names.has(name))throw new Error('Missing required collection: '+name);
  for(const name of ['TinerEX Пользователи','TinerEX Заявки','TinerEX Черновики','TinerEX Открытия бокса']) {
    const rows=snapshot.collections.find(t=>t.name===name)?.rows.slice(1)||[],ids=new Set();
    for(const row of rows) {const id=String(row[0]??'');if(!id||ids.has(id))throw new Error('Missing/duplicate ID in '+name);ids.add(id);}
  }
  return snapshot;
}
export function balanceManifest(snapshot) {
  validateSnapshot(snapshot);
  const catalog=new Map(snapshot.collections.map(t=>[t.name,{row_count:t.rows.length,hidden:Number(t.hidden)}]));
  const loaded=new Map(snapshot.collections.map(t=>[t.name,t.rows]));
  // Reconciliation runs on a COPY, retaining the export's raw balance markers unchanged.
  const adapter=createBook(catalog,loaded);
  const engine=createBusinessEngine({SpreadsheetApp:{getActiveSpreadsheet:()=>adapter.book,flush(){}},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},Utilities:{getUuid:()=>crypto.randomUUID()}});
  const users=snapshot.collections.find(t=>t.name==='TinerEX Пользователи').rows.slice(1).map(row=>{
    const id=String(row[0]),status=engine.dispatch('case_status',{userId:id});
    return {id,rex_tenths:status.florcoin_balance_tenths,crypto:status.prize_balances,bonus_opens:status.bonus_opens,next_free_at:status.next_free_at,inventory:status.inventory,withdrawals:status.withdrawals,archived_uah:row.slice(12,15)};
  });
  return {snapshotId:snapshot.snapshotId,sourceHash:BUSINESS_SOURCE_HASH,collections:snapshot.collections.map(t=>({name:t.name,rows:t.rows.length,hash:digest(t.rows)})),users};
}
export function prepareMigration(snapshot) {
  const manifest=balanceManifest(snapshot),lines=[];
  lines.push(`UPDATE d1_meta SET snapshot_id=${sql(snapshot.snapshotId)},source_hash=${sql(BUSINESS_SOURCE_HASH)} WHERE id=1 AND import_state='pending' AND revision=0 AND snapshot_id='';`);
  for(const t of snapshot.collections) {
    lines.push(`INSERT INTO d1_collections(name,row_count,hidden) VALUES(${sql(t.name)},${t.rows.length},${Number(Boolean(t.hidden))});`);
    t.rows.forEach((row,i)=>{
      const data=sql(JSON.stringify(row));
      lines.push(`INSERT INTO d1_records(collection,position,data) VALUES(${sql(t.name)},${i+1},${data});`);
      lines.push(`INSERT INTO d1_reports(revision,collection,position,data) VALUES(0,${sql(t.name)},${i+1},${data});`);
    });
  }
  return {manifest,sql:lines.join('\n')+'\n'};
}
export const verificationSQL=`SELECT 'meta' kind,'' collection,0 position,json_object('snapshot_id',snapshot_id,'source_hash',source_hash,'revision',revision,'import_state',import_state) data FROM d1_meta UNION ALL SELECT 'collection',name,0,json_object('row_count',row_count,'hidden',hidden) FROM d1_collections UNION ALL SELECT 'row',collection,position,data FROM d1_records UNION ALL SELECT 'report',collection,position,json_object('revision',revision,'delivered_at',delivered_at,'record',json(data)) FROM d1_reports ORDER BY kind,collection,position;`;
export function verifyMigration(snapshot,rows) {
  const expected=balanceManifest(snapshot),meta=rows.filter(r=>r.kind==='meta');
  if(meta.length!==1)throw new Error('Missing database metadata');
  const state=JSON.parse(meta[0].data);
  if(state.snapshot_id!==snapshot.snapshotId||state.source_hash!==BUSINESS_SOURCE_HASH||state.revision!==0||state.import_state!=='pending')throw new Error('Wrong database or already active');
  const tables=rows.filter(r=>r.kind==='collection');
  if(tables.length!==snapshot.collections.length)throw new Error('Collection count differs');
  let count=0;
  for(const table of snapshot.collections) {
    const catalog=tables.find(r=>r.collection===table.name),data=rows.filter(r=>r.kind==='row'&&r.collection===table.name).sort((a,b)=>a.position-b.position);
    if(!catalog||JSON.parse(catalog.data).row_count!==table.rows.length||Boolean(JSON.parse(catalog.data).hidden)!==Boolean(table.hidden)||data.length!==table.rows.length||data.some((r,i)=>r.position!==i+1||JSON.stringify(JSON.parse(r.data))!==JSON.stringify(table.rows[i])))throw new Error('Data mismatch: '+table.name);
    count+=data.length;
  }
  if(rows.filter(r=>r.kind==='row').length!==count)throw new Error('Unexpected records');
  const reports=rows.filter(r=>r.kind==='report');
  if(reports.length!==count)throw new Error('Initial report queue incomplete');
  const reportKeys=new Set();
  for(const report of reports) {
    const key=JSON.stringify([report.collection,report.position]),data=JSON.parse(report.data),table=snapshot.collections.find(t=>t.name===report.collection);
    if(reportKeys.has(key)||data.revision!==0||data.delivered_at!==null||!table||JSON.stringify(data.record)!==JSON.stringify(table.rows[report.position-1]))throw new Error('Initial report mismatch');
    reportKeys.add(key);
  }
  const actual={...snapshot,collections:snapshot.collections.map(table=>tables.find(r=>r.collection===table.name)).map(r=>({name:r.collection,hidden:Boolean(JSON.parse(r.data).hidden),rows:rows.filter(v=>v.kind==='row'&&v.collection===r.collection).sort((a,b)=>a.position-b.position).map(v=>JSON.parse(v.data))}))};
  const compared=balanceManifest(actual);
  if(digest(expected.users)!==digest(compared.users))throw new Error('Balance reconciliation differs');
  return `UPDATE d1_meta SET import_state='verified' WHERE id=1 AND revision=0 AND import_state='pending' AND snapshot_id=${sql(snapshot.snapshotId)} AND source_hash=${sql(BUSINESS_SOURCE_HASH)} AND (SELECT count(*) FROM d1_records)=${count};\n`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const [mode,input,third,fourth]=process.argv.slice(2);
  const destination=mode==='prepare'?third:fourth;
  if(!destination||!['prepare','verify'].includes(mode))throw new Error('Usage: prepare snapshot.json output-dir OR verify snapshot.json d1-result.json output-dir');
  fs.mkdirSync(destination,{recursive:true});
  // Clear executable artifacts even if JSON parsing or reading fails.
  const blocked='-- BLOCKED: verification has not succeeded.\n';
  fs.writeFileSync(path.join(destination,'activate.sql'),blocked);
  if(mode==='prepare') {
    fs.writeFileSync(path.join(destination,'import.sql'),blocked);
    fs.writeFileSync(path.join(destination,'verify.sql'),blocked);
    fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify({status:'blocked'}));
  }
  const snapshot=JSON.parse(fs.readFileSync(input,'utf8'));
  if(mode==='prepare') {
    const result=prepareMigration(snapshot);
    fs.writeFileSync(path.join(destination,'import.sql'),result.sql);
    fs.writeFileSync(path.join(destination,'manifest.json'),JSON.stringify(result.manifest,null,2));
    fs.writeFileSync(path.join(destination,'verify.sql'),verificationSQL);
  } else {
    const raw=JSON.parse(fs.readFileSync(third,'utf8')),rows=raw[0]?.results||raw.results||raw;
    const activation=path.join(destination,'activate.sql');
    fs.writeFileSync(activation,verifyMigration(snapshot,rows));
  }
  console.log('Local migration files prepared; nothing uploaded or activated.');
}
