import 'dotenv/config';
import { readFile } from 'node:fs/promises';

const token = process.env.SUPPORT_BOT_TOKEN?.trim();
const expected = (process.env.SUPPORT_USERNAME || 'TinerexSupportBot').replace(/^@/, '');
if (!token) throw new Error('SUPPORT_BOT_TOKEN is missing');

async function telegram(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    body: body instanceof FormData ? body : JSON.stringify(body),
    headers: body instanceof FormData ? undefined : { 'content-type': 'application/json' },
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`${method}: ${result.description || response.status}`);
  return result.result;
}

const account = await telegram('getMe', {});
if (account.username?.toLowerCase() !== expected.toLowerCase()) {
  throw new Error(`Token belongs to @${account.username}, expected @${expected}`);
}

const bytes = await readFile(new URL('../public/assets/support-avatar.jpg', import.meta.url));
const form = new FormData();
form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }));
form.append('avatar', new File([bytes], 'tinerex-support-avatar.jpg', { type: 'image/jpeg' }));
await telegram('setMyProfilePhoto', form);
console.log(`Updated @${account.username} profile photo`);
