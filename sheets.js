import fs from 'node:fs';
import crypto from 'node:crypto';
import { JWT } from 'google-auth-library';
import { db } from './db.js';

const spreadsheetId = process.env.GOOGLE_SHEET_ID?.trim();
const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_FILE?.trim();
const webhookUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL?.trim();
const webhookSecret = process.env.GOOGLE_SHEET_WEBHOOK_SECRET?.trim();
const webhookEnabled = Boolean(webhookUrl && webhookSecret);
const enabled = webhookEnabled || Boolean(spreadsheetId && keyFile);
const headers = ['Номер заявки','Telegram ID','Username','Имя','Товар','Сеть','Сумма UAH','Количество','Получатель','Статус','Чек прикреплён','Создана UTC','Обновлена UTC','Кешбэк Tinerex','Реферер ID'];
const signedJson = value => JSON.stringify(value).replace(/[\u007f-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4,'0')}`);
let auth;
let pending;
let timer;

async function request(method, range, body, query = '') {
  if (!auth) {
    const credentials = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
    if (credentials.type !== 'service_account' || !credentials.client_email || !credentials.private_key) throw new Error('Invalid Google service account file');
    auth = new JWT({ email:credentials.client_email, key:credentials.private_key, scopes:['https://www.googleapis.com/auth/spreadsheets'] });
  }
  const token = await auth.getAccessToken();
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}${query}`;
  const response = await fetch(url, { method, headers:{ Authorization:`Bearer ${token.token}`, ...(body ? {'Content-Type':'application/json'} : {}) }, body:body ? JSON.stringify(body) : undefined, signal:AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Google Sheets HTTP ${response.status}: ${(await response.text()).slice(0,180)}`);
  return response.json();
}

function orderRows() {
  return db.prepare(`SELECT o.public_code,o.user_id,u.username,u.first_name,o.asset,o.network,o.uah_amount,o.crypto_amount,o.recipient,o.status,o.receipt_path,o.created_at,o.updated_at,o.cashback_florcoin_tenths,u.referrer_id
    FROM orders o JOIN users u ON u.tg_id=o.user_id ORDER BY o.id`).all().map(o => [
    String(o.public_code),String(o.user_id),o.username ? '@'+o.username:'',o.first_name || '',o.asset,o.network || '',o.uah_amount,o.crypto_amount,o.recipient,o.status,o.receipt_path ? 'Да':'Нет',o.created_at,o.updated_at,o.cashback_florcoin_tenths/10,o.referrer_id || ''
  ]);
}

export async function syncOrdersToSheet() {
  if (!enabled) return false;
  if (pending) return pending;
  pending = (async () => {
    if (webhookEnabled) {
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(webhookUrl)) throw new Error('Invalid Apps Script webhook URL');
      const payload = {issuedAt:Date.now(),rows:orderRows()};
      const signature = crypto.createHmac('sha256',webhookSecret).update(signedJson(payload)).digest('base64url');
      const response = await fetch(webhookUrl,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({...payload,signature}),signal:AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error(`Apps Script HTTP ${response.status}`);
      const result = await response.json();
      if (result.ok !== true) throw new Error(`Apps Script rejected sync: ${String(result.error || 'unknown').slice(0,100)}`);
      return true;
    }
    const existing = (await request('GET','A:O',undefined,'?valueRenderOption=UNFORMATTED_VALUE')).values || [];
    if (!existing.length) await request('PUT','A1:O1',{values:[headers]},'?valueInputOption=RAW');
    const byCode = new Map(existing.slice(1).map((row,index) => [String(row[0] || ''), { row:index+2, values:row }]));
    const updates = [], additions = [];
    for (const row of orderRows()) {
      const current = byCode.get(row[0]);
      if (!current) additions.push(row);
      else if (JSON.stringify(Array.from({length:headers.length},(_,i)=>String(current.values[i] ?? ''))) !== JSON.stringify(row.map(String))) updates.push({range:`A${current.row}:O${current.row}`,values:[row]});
    }
    if (updates.length) {
      const token = await auth.getAccessToken();
      const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {method:'POST',headers:{Authorization:`Bearer ${token.token}`,'Content-Type':'application/json'},body:JSON.stringify({valueInputOption:'RAW',data:updates}),signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error(`Google Sheets update HTTP ${response.status}: ${(await response.text()).slice(0,180)}`);
    }
    if (additions.length) await request('POST','A:O',{values:additions},'?valueInputOption=RAW&insertDataOption=INSERT_ROWS');
    return true;
  })().finally(() => { pending = null; });
  return pending;
}

export function queueSheetSync() {
  if (!enabled) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncOrdersToSheet().catch(error => console.warn('Google Sheets sync failed; will retry:',error.message)), 1000);
  timer.unref();
}

export function startSheetSync() {
  if (!enabled) { console.log('Google Sheets sync disabled: set Apps Script webhook URL and secret or service account credentials'); return; }
  queueSheetSync();
  setInterval(queueSheetSync,60_000).unref();
}
