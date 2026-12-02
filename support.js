import { Bot, InlineKeyboard } from 'grammy';
import { db } from './support-db.js';

const token = process.env.SUPPORT_BOT_TOKEN?.trim();
const username = (process.env.SUPPORT_USERNAME || 'TinerexSupportBot').replace(/^@/, '');
const operatorIds = new Set(['6088315974', '1246079025']);
const saveMapping = db.prepare('INSERT OR REPLACE INTO support_messages(admin_chat_id,admin_message_id,customer_id,customer_message_id) VALUES (?,?,?,?)');
const findMapping = db.prepare('SELECT customer_id,customer_message_id FROM support_messages WHERE admin_chat_id=? AND admin_message_id=?');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);

export const supportBot = token ? new Bot(token) : null;

if (supportBot) {
  if (token === process.env.BOT_TOKEN) throw new Error('SUPPORT_BOT_TOKEN must differ from BOT_TOKEN');
  supportBot.command('start', ctx => ctx.reply(operatorIds.has(String(ctx.from?.id))
    ? 'Панель поддержки TinerEX готова. Чтобы ответить клиенту, нажмите кнопку «Ответить» под его сообщением.'
    : 'Добро пожаловать в поддержку TinerEX 💚\n\nРасскажите, что произошло при использовании приложения. Если вопрос касается заявки, укажите её шестизначный номер. Мы поможем разобраться.'));
  supportBot.command('help', ctx => ctx.reply(operatorIds.has(String(ctx.from?.id))
    ? 'Вы оператор поддержки TinerEX. Новые обращения приходят в этот чат. Нажмите кнопку «Ответить» под сообщением клиента, затем напишите ответ или прикрепите файл.'
    : 'Напишите сообщение или прикрепите фото. Если вопрос по заказу, укажите его шестизначный номер.'));

  supportBot.callbackQuery('support:reply', async ctx => {
    const operatorId = String(ctx.from.id);
    const message = ctx.callbackQuery.message;
    if (!operatorIds.has(operatorId) || message?.chat.type !== 'private' || String(message.chat.id) !== operatorId) {
      return ctx.answerCallbackQuery({ text: 'Недоступно', show_alert: true });
    }
    const target = findMapping.get(operatorId, message.message_id);
    if (!target) return ctx.answerCallbackQuery({ text: 'Обращение не найдено', show_alert: true });
    try {
      const prompt = await ctx.api.sendMessage(operatorId, 'Напишите ответ клиенту:', {
        reply_parameters: { message_id: message.message_id },
        reply_markup: { force_reply: true, input_field_placeholder: 'Ваш ответ клиенту' }
      });
      saveMapping.run(operatorId, prompt.message_id, target.customer_id, target.customer_message_id);
      await ctx.answerCallbackQuery();
    } catch (error) {
      console.error('Support reply prompt failed:', error.message);
      await ctx.answerCallbackQuery({ text: 'Не удалось открыть ответ', show_alert: true });
    }
  });

  supportBot.callbackQuery('support:customer_reply', async ctx => {
    const message = ctx.callbackQuery.message;
    if (message?.chat.type !== 'private' || String(message.chat.id) !== String(ctx.from.id) || operatorIds.has(String(ctx.from.id))) {
      return ctx.answerCallbackQuery({ text: 'Недоступно', show_alert: true });
    }
    try {
      await ctx.api.sendMessage(ctx.from.id, 'Напишите ответ поддержке:', {
        reply_parameters: { message_id: message.message_id },
        reply_markup: { force_reply: true, input_field_placeholder: 'Ваш ответ поддержке' }
      });
      await ctx.answerCallbackQuery();
    } catch (error) {
      console.error('Customer reply prompt failed:', error.message);
      await ctx.answerCallbackQuery({ text: 'Не удалось открыть ответ', show_alert: true });
    }
  });

  supportBot.on('message', async ctx => {
    const chatId = String(ctx.chat.id);
    const isAdminChat = ctx.chat.type === 'private' && operatorIds.has(chatId);
    if (isAdminChat) {
      if (String(ctx.from?.id) !== chatId) return;
      const repliedId = ctx.message.reply_to_message?.message_id;
      if (!repliedId) return ctx.reply('Нажмите кнопку «Ответить» под сообщением клиента.');
      const target = findMapping.get(chatId, repliedId);
      if (!target) return ctx.reply('Не нашёл клиента для этого сообщения. Ответьте на карточку обращения или сообщение клиента.');
      try {
        await ctx.api.copyMessage(target.customer_id, ctx.chat.id, ctx.message.message_id, {
          reply_parameters: { message_id: target.customer_message_id, allow_sending_without_reply: true },
          reply_markup: new InlineKeyboard().text('💬 Ответить', 'support:customer_reply')
        });
        await ctx.reply('✅ Ответ отправлен клиенту.');
      } catch (error) {
        console.error('Support reply failed:', error.message);
        await ctx.reply('Не удалось доставить ответ. Возможно, клиент заблокировал бота.');
      }
      return;
    }
    if (ctx.chat.type !== 'private' || ctx.from?.is_bot) return;
    const customerId = String(ctx.from.id);
    const name = ctx.from.username ? `@${escapeHtml(ctx.from.username)}` : escapeHtml([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' '));
    let delivered = 0;
    for (const operatorId of operatorIds) {
      try {
        const header = await ctx.api.sendMessage(operatorId, `<b>Обращение в поддержку</b>\nКлиент: ${name || 'Без имени'}\nTelegram ID: <code>${customerId}</code>`, { parse_mode: 'HTML' });
        saveMapping.run(operatorId, header.message_id, customerId, ctx.message.message_id);
        const forwarded = await ctx.api.copyMessage(operatorId, ctx.chat.id, ctx.message.message_id, {
          reply_parameters: { message_id: header.message_id },
          reply_markup: new InlineKeyboard().text('💬 Ответить', 'support:reply')
        });
        saveMapping.run(operatorId, forwarded.message_id, customerId, ctx.message.message_id);
        delivered++;
      } catch (error) { console.error(`Support delivery to operator ${operatorId} failed:`, error.message); }
    }
    await ctx.reply(delivered ? 'Сообщение получено. Ответим вам здесь 💚' : 'Не удалось передать сообщение поддержке. Попробуйте ещё раз чуть позже.');
  });
  supportBot.catch(error => console.error('Support bot error:', error.error));
}

export async function startSupportBot() {
  if (!supportBot) {
    console.log('Support bot disabled: set SUPPORT_BOT_TOKEN to accept messages');
    return;
  }
  const account = await supportBot.api.getMe();
  if (account.username?.toLowerCase() !== username.toLowerCase()) throw new Error(`SUPPORT_BOT_TOKEN belongs to @${account.username}, expected @${username}`);
  await supportBot.api.setMyCommands([
    { command: 'start', description: 'Написать в поддержку' },
    { command: 'help', description: 'Как обратиться в поддержку' }
  ]);
  supportBot.start({ onStart: info => console.log(`Support bot @${info.username} started`) }).catch(error => console.error('Support polling failed:', error));
}
