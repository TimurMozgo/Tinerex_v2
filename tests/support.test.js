import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('reply buttons route operator and customer messages to the right chats', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tinerex-support-'));
  process.env.DB_PATH = path.join(directory, 'support.sqlite');
  process.env.BOT_TOKEN = '123456:main-test';
  process.env.SUPPORT_BOT_TOKEN = '123456:support-test';
  process.env.SUPPORT_USERNAME = 'TinerexSupportBot';
  process.env.ADMIN_CHAT_ID = '6088315974';

  const { supportBot } = await import('../support.js');
  supportBot.botInfo = { id: 999, is_bot: true, first_name: 'Support', username: 'TinerexSupportBot' };
  const calls = [];
  let nextMessageId = 100;
  supportBot.api.config.use(async (_prev, method, payload) => {
    const result = { message_id: nextMessageId++ };
    calls.push({ method, payload, result });
    return { ok: true, result };
  });
  const customerMessage = (id, messageId) => ({
    message_id: messageId, date: 1, chat: { id, type: 'private', first_name: 'Customer' },
    from: { id, is_bot: false, first_name: 'Customer', username: `customer${id}` }, text: 'Где моя заявка?'
  });
  const adminReply = (operatorId, replyToId, messageId, fromId = operatorId) => ({
    message_id: messageId, date: 1, chat: { id: operatorId, type: 'private', first_name: 'Operator' },
    from: { id: fromId, is_bot: false, first_name: 'Operator' },
    reply_to_message: { message_id: replyToId }, text: 'Проверяем заявку.'
  });
  const replyButton = (chatId, messageId, data = 'support:reply', fromId = chatId) => ({
    id: `callback-${messageId}-${fromId}`, from: { id: fromId, is_bot: false, first_name: 'User' },
    chat_instance: 'test', data,
    message: { message_id: messageId, date: 1, chat: { id: chatId, type: 'private', first_name: 'User' } }
  });

  try {
    await supportBot.handleUpdate({ update_id: 1, message: customerMessage(111, 10) });
    await supportBot.handleUpdate({ update_id: 2, message: customerMessage(222, 20) });
    const adminCopies = calls.filter(call => call.method === 'copyMessage' && ['6088315974', '1246079025'].includes(String(call.payload.chat_id)));
    assert.equal(adminCopies.length, 4);
    assert.ok(adminCopies.every(call => call.payload.reply_markup.inline_keyboard[0][0].callback_data === 'support:reply'));

    const countBeforeUnauthorized = calls.length;
    await supportBot.handleUpdate({ update_id: 3, message: adminReply(6088315974, 100, 30, 777) });
    assert.equal(calls.length, countBeforeUnauthorized);

    const firstCopy = adminCopies.find(call => String(call.payload.chat_id) === '6088315974' && String(call.payload.from_chat_id) === '111');
    await supportBot.handleUpdate({ update_id: 4, callback_query: replyButton(6088315974, firstCopy.result.message_id) });
    const prompt = calls.findLast(call => call.method === 'sendMessage' && call.payload.text === 'Напишите ответ клиенту:');
    assert.equal(prompt.payload.reply_markup.force_reply, true);
    await supportBot.handleUpdate({ update_id: 5, message: adminReply(6088315974, prompt.result.message_id, 31) });
    await supportBot.handleUpdate({ update_id: 6, message: adminReply(1246079025, 107, 32) });
    const replies = calls.filter(call => call.method === 'copyMessage' && ['111', '222'].includes(String(call.payload.chat_id)));
    assert.deepEqual(replies.map(call => String(call.payload.chat_id)), ['111', '222']);
    assert.deepEqual(replies.map(call => call.payload.reply_parameters.message_id), [10, 20]);
    assert.ok(replies.every(call => call.payload.reply_markup.inline_keyboard[0][0].callback_data === 'support:customer_reply'));

    await supportBot.handleUpdate({ update_id: 7, callback_query: replyButton(111, replies[0].result.message_id, 'support:customer_reply') });
    const customerPrompt = calls.findLast(call => call.method === 'sendMessage' && call.payload.text === 'Напишите ответ поддержке:');
    assert.equal(customerPrompt.payload.chat_id, 111);
    assert.equal(customerPrompt.payload.reply_markup.force_reply, true);
    const followUp = { ...customerMessage(111, 40), reply_to_message: { message_id: customerPrompt.result.message_id }, text: 'Дополнительные сведения' };
    await supportBot.handleUpdate({ update_id: 8, message: followUp });
    assert.equal(calls.filter(call => call.method === 'copyMessage' && ['6088315974', '1246079025'].includes(String(call.payload.chat_id))).length, 6);
  } finally {
    await import('../support-db.js').then(({ db }) => db.close());
    if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith('tinerex-support-')) throw new Error('Unsafe test cleanup path');
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
