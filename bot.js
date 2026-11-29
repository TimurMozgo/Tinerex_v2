import { Bot, InlineKeyboard, InputFile } from 'grammy';
import fs from 'node:fs';
import { completeOrder, rejectOrder, finishCaseWithdrawal, tokenAmount, db, setSetting, adminAvailability, setAdminAvailability, customerStats, upsertUser } from './db.js';
import { queueSheetSync } from './sheets.js';

const token = process.env.BOT_TOKEN;
if (!token) throw new Error('BOT_TOKEN is required');
export const bot = new Bot(token);
const adminId = Number(process.env.ADMIN_CHAT_ID);
if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error('ADMIN_CHAT_ID is required');
const isAdmin = ctx => ctx.from?.id === adminId;
const html = value => String(value ?? '—').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = n => Number(n).toFixed(2);

bot.command('start', async ctx => {
  const payload = ctx.match?.trim() || '';
  upsertUser(ctx.from, payload);
  const keyboard = new InlineKeyboard().webApp('Открыть TinerEX', process.env.WEBAPP_URL || 'https://example.com');
  await ctx.reply('Добро пожаловать в TinerEX. Откройте приложение, чтобы создать заявку.', { reply_markup: keyboard });
});
bot.command('help', async ctx => {
  const username = (process.env.SUPPORT_USERNAME || 'TinerexSupportBot').replace(/^@/, '');
  await ctx.reply(`Поддержка TinerEX: @${username}. Если вопрос по заявке, укажите её шестизначный номер.`);
});
bot.command('setrate', async ctx => {
  if (!isAdmin(ctx)) return;
  const rate = Number(ctx.match?.trim()?.replace(',', '.'));
  if (!Number.isFinite(rate) || rate <= 0) return ctx.reply('Использование: /setrate 60');
  setSetting('usd_uah_rate', rate);
  await ctx.reply(`Курс UAH за 1 USDT: ${rate}`);
});
bot.command('online', async ctx => {
  if (!isAdmin(ctx)) return;
  const status = setAdminAvailability(true);
  await ctx.reply(`Вы онлайн до ${new Date(status.until).toLocaleString('ru-RU', { timeZone: 'Europe/Kyiv' })} (Киев). Перед сном: /offline`);
});
bot.command('offline', async ctx => {
  if (!isAdmin(ctx)) return;
  setAdminAvailability(false);
  await ctx.reply('Вы офлайн. Заявки продолжают приниматься, статус в приложении обновится в течение 15 секунд.');
});
bot.command('status', async ctx => {
  if (!isAdmin(ctx)) return;
  const status = adminAvailability();
  await ctx.reply(status.online ? `Вы онлайн до ${new Date(status.until).toLocaleString('ru-RU', { timeZone: 'Europe/Kyiv' })} (Киев).` : 'Вы офлайн.');
});
function orderCaption(order, suffix = '') {
  const customer = customerStats(order.user_id);
  const reputation = { neutral:'без оценки', trusted:'надёжный', watch:'проверять', blocked:'не обслуживать' }[customer?.reputation] || 'без оценки';
  const history = customer ? `\nИстория: ${customer.completed_orders} выполнено · ${money(customer.completed_uah)} UAH · ${customer.rejected_orders} отклонено\nРепутация: <b>${reputation}</b>` : '';
  const destination = order.asset === 'STARS' ? `Получатель Stars: <code>${html(order.recipient)}</code>\nКупить вручную на Fragment и подтвердить выдачу.` : `Сеть: <b>${html(order.network || 'не указана (старая заявка)')}</b>\nКошелёк: <code>${html(order.recipient)}</code>`;
  return `<b>Заявка #${order.public_code || order.id}${suffix}</b>\nКлиент: ${html(order.username ? '@' + order.username : order.first_name)} (ID <code>${html(order.user_id)}</code>)${history}\nРеферер: ${html(order.referrer_id)}\nСумма: <b>${money(order.uah_amount)} UAH</b>\nКешбэк: <b>${html(order.cashback_florcoin_tenths / 10)} Tinerex</b>\nВыдать: <b>${html(order.crypto_amount)} ${html(order.asset)}</b>\n${destination}`;
}
export async function notifyAdminOrder(order) {
  const keyboard = new InlineKeyboard()
    .text('✅ Выдал вручную', `order:complete:${order.id}`)
    .text('❌ Отклонить', `order:reject:${order.id}`);
  await bot.api.sendPhoto(adminId, new InputFile(fs.createReadStream(order.receipt_path)), {
    caption: orderCaption(order), parse_mode: 'HTML', reply_markup: keyboard
  });
}
export async function notifyAdminCase(opening) {
  const keyboard = new InlineKeyboard().text('✅ Отправил приз', `case:delivered:${opening.id}`);
  const names = { daily: 'Сияние', spark: 'Искра', pulse: 'Импульс', legend: 'Легенда' };
  const boxName = opening.box_id === 'spark' && ['free','referral'].includes(opening.payment_method) ? 'Сияние' : names[opening.box_id] || 'Сияние';
  await bot.api.sendMessage(adminId, `<b>Приз бокса #${opening.id} · ${html(boxName)}</b>\nКлиент: <code>${html(opening.user_id)}</code>\nНачислено: <b>${html(opening.prize_amount)} ${html(opening.prize_asset)}</b>\nКошелёк: <code>${html(opening.payout_address)}</code>\nОтправьте токены вручную и подтвердите.`, { parse_mode: 'HTML', reply_markup: keyboard });
}
export async function notifyAdminCaseWithdrawal(withdrawal) {
  const keyboard = new InlineKeyboard()
    .text('✅ Отправил', `casewithdraw:delivered:${withdrawal.id}`)
    .text('❌ Отклонить', `casewithdraw:rejected:${withdrawal.id}`);
  await bot.api.sendMessage(adminId, `<b>Вывод бонусов #${withdrawal.id}</b>\nКлиент: <code>${html(withdrawal.user_id)}</code>\nВыдать: <b>${html(tokenAmount(withdrawal.amount_units))} ${html(withdrawal.asset)}</b>\nTON-адрес: <code>${html(withdrawal.payout_address)}</code>`, { parse_mode:'HTML', reply_markup:keyboard });
}
bot.callbackQuery(/^order:(complete|reject):(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: 'Недоступно', show_alert: true });
  const [, action, rawId] = ctx.match;
  const order = action === 'complete' ? completeOrder(Number(rawId)) : rejectOrder(Number(rawId));
  if (!order) return ctx.answerCallbackQuery({ text: 'Заявка уже обработана', show_alert: true });
  queueSheetSync();
  await ctx.editMessageCaption({ caption: orderCaption(order, action === 'complete' ? ' ✅ Выдано' : ' ❌ Отклонено'), parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } });
  await ctx.answerCallbackQuery({ text: 'Готово' });
  try { await bot.api.sendMessage(order.user_id, action === 'complete' ? `Заявка #${order.public_code || order.id} выполнена. ${order.crypto_amount} ${order.asset} ${order.asset === 'STARS' ? `куплены для ${order.recipient}` : `отправлено вручную в сети ${order.network || 'не указана'}`}. Откройте TinerEX и проверьте бонусный баланс.` : `Заявка #${order.public_code || order.id} отклонена. Свяжитесь с поддержкой.`); }
  catch (error) { console.warn('Could not notify customer:', error.message); }
});
bot.callbackQuery(/^case:delivered:(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: 'Недоступно', show_alert: true });
  const changed = db.prepare("UPDATE case_openings SET status='delivered' WHERE id=? AND status='pending'").run(Number(ctx.match[1]));
  if (!changed.changes) return ctx.answerCallbackQuery({ text: 'Уже обработано', show_alert: true });
  const prize = db.prepare('SELECT * FROM case_openings WHERE id=?').get(Number(ctx.match[1]));
  await ctx.editMessageText(`<b>Приз #${prize.id} ✅ Отправлен</b>\nКлиент: <code>${html(prize.user_id)}</code>\n${html(prize.prize_amount)} ${html(prize.prize_asset)}`, { parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } });
  await ctx.answerCallbackQuery({ text: 'Готово' });
  try { await bot.api.sendMessage(prize.user_id, `Приз бокса #${prize.id}: ${prize.prize_amount} ${prize.prize_asset} отправлен.`); }
  catch (error) { console.warn('Could not notify customer:', error.message); }
});
bot.callbackQuery(/^casewithdraw:(delivered|rejected):(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: 'Недоступно', show_alert: true });
  const [,action,rawId] = ctx.match;
  const withdrawal = finishCaseWithdrawal(Number(rawId),action);
  if (!withdrawal) return ctx.answerCallbackQuery({ text: 'Уже обработано', show_alert: true });
  const amount = tokenAmount(withdrawal.amount_units);
  await ctx.editMessageText(`<b>Вывод #${withdrawal.id} ${action === 'delivered' ? '✅ Отправлен' : '❌ Отклонён'}</b>\nКлиент: <code>${html(withdrawal.user_id)}</code>\n${html(amount)} ${html(withdrawal.asset)}`, { parse_mode:'HTML', reply_markup:{ inline_keyboard:[] } });
  await ctx.answerCallbackQuery({ text:'Готово' });
  try { await bot.api.sendMessage(withdrawal.user_id, action === 'delivered' ? `Вывод #${withdrawal.id}: ${amount} ${withdrawal.asset} отправлен.` : `Вывод #${withdrawal.id} отклонён. ${amount} ${withdrawal.asset} возвращены на бонусный баланс.`); }
  catch (error) { console.warn('Could not notify customer:',error.message); }
});
bot.catch(error => console.error('Bot error:', error.error));

export async function startBot() {
  await bot.api.setMyCommands([
    { command: 'start', description: 'Открыть TinerEX' },
    { command: 'help', description: 'Связаться с поддержкой' },
    { command: 'setrate', description: 'Установить UAH/USDT (админ)' },
    { command: 'online', description: 'Включить статус на 8 часов (админ)' },
    { command: 'offline', description: 'Выключить статус (админ)' },
    { command: 'status', description: 'Проверить статус (админ)' }
  ]);
  bot.start({ onStart: info => console.log(`Bot @${info.username} started`) }).catch(error => console.error('Bot polling failed:', error));
}
