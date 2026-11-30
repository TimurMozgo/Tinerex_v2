import { readFile } from 'node:fs/promises';
import { createHmac } from 'node:crypto';

const lines = (await readFile(new URL('../.env', import.meta.url), 'utf8')).split(/\r?\n/);
const setting = name => lines.find(line => line.startsWith(`${name}=`))?.slice(name.length + 1).trim() || '';
const url = setting('GOOGLE_SHEET_WEBHOOK_URL');
const secret = setting('GOOGLE_SHEET_WEBHOOK_SECRET');
if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) || secret.length < 32) {
  throw new Error('Apps Script URL or signing secret is missing from local .env');
}

const signed = JSON.stringify({ issuedAt: Date.now(), action: 'settings', payload: {} });
const signature = createHmac('sha256', secret).update(signed).digest('base64url');
const response = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ signed, signature }),
  signal: AbortSignal.timeout(25000),
});
if (!response.ok) throw new Error(`Apps Script HTTP ${response.status}`);
const result = await response.json();
if (!result.ok || !Number.isFinite(result.data?.usdUahRate)) {
  throw new Error(`Apps Script Pages backend is not ready: ${result.error || 'invalid response'}`);
}
console.log(`Apps Script ready; USD/UAH=${result.data.usdUahRate}; card=${result.data.card ? 'set' : 'missing'}`);
