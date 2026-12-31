import fs from 'node:fs';
import Database from 'better-sqlite3';
import {d1Action} from '../../cloudflare-worker/src/d1-store.js';
import {BUSINESS_SOURCE_HASH} from '../../cloudflare-worker/src/d1-business.generated.js';

export function fixture(verified=true) {
  const sqlite=new Database(':memory:');
  sqlite.exec(fs.readFileSync('cloudflare-worker/migrations/0001_business.sql','utf8'));
  sqlite.exec(fs.readFileSync('cloudflare-worker/migrations/0002_sales_exclusions.sql','utf8'));
  sqlite.prepare('UPDATE d1_meta SET import_state=?,source_hash=?,snapshot_id=?').run(verified?'verified':'pending',BUSINESS_SOURCE_HASH,'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa');
  let fail=false;
  const db={prepare(sql){const item={sql,args:[],bind(...args){return {...item,args};},async first(){return sqlite.prepare(sql).get(...this.args);},async run(){return sqlite.prepare(sql).run(...this.args);},async all(){return {results:sqlite.prepare(sql).all(...this.args)};}};return item;},async batch(items){
    await Promise.resolve();
    return sqlite.transaction(()=>items.map((item,i)=>{if(fail&&i>1){fail=false;throw new Error('injected write failure');}const s=sqlite.prepare(item.sql);if(s.reader)return {results:s.all(...item.args),meta:{changes:0}};const result=s.run(...item.args);return {results:[],meta:{changes:result.changes}};}))();
  }};
  const env={DATA_BACKEND:'d1',DB:db},call=(action,payload)=>d1Action(env,action,payload);
  return {sqlite,db,env,call,failNext(){fail=true;}};
}
