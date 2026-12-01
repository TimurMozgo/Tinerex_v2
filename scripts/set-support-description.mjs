import 'dotenv/config';

const token = process.env.SUPPORT_BOT_TOKEN?.trim();
const expected = (process.env.SUPPORT_USERNAME || 'TinerexSupportBot').replace(/^@/, '');
if (!token) throw new Error('SUPPORT_BOT_TOKEN is missing');

const shortDescription = 'Поддержка TinerEX 💚 Поможем с заявками и работой приложения.';
const description = [
  'Добро пожаловать в поддержку TinerEX 💚',
  'Расскажите, что произошло, и при необходимости приложите скриншот.',
  'Если вопрос касается заказа, укажите его шестизначный номер из кабинета.',
  'Оператор ответит вам здесь, в чате.',
].join('\n\n');

async function telegram(method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`${method}: ${result.description || response.status}`);
  return result.result;
}

const account = await telegram('getMe');
if (account.username?.toLowerCase() !== expected.toLowerCase()) {
  throw new Error(`Token belongs to @${account.username}, expected @${expected}`);
}

await telegram('setMyShortDescription', { short_description: shortDescription });
await telegram('setMyDescription', { description });
const [savedShort, savedDescription] = await Promise.all([
  telegram('getMyShortDescription'),
  telegram('getMyDescription'),
]);
if (savedShort.short_description !== shortDescription || savedDescription.description !== description) {
  throw new Error('Telegram did not return the expected support descriptions');
}
console.log(`Updated and verified @${account.username} descriptions`);
