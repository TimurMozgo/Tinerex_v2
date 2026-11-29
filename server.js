import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getOrder, createOrder, markPaid, upsertUser, customerStats, setCustomerReputation, caseStatus, openCase, setCaseWallet, requestCaseWithdrawal, finishCaseWithdrawal, caseMinimums, casePrizePools, setCasePrizePool, tokenUnits, tokenAmount, setSetting, adminAvailability, setAdminAvailability, completeOrder, rejectOrder, pendingCashbackRewards, acknowledgeCashbackReward, caseIds, paidCaseIds, caseAssets } from './db.js';
import { assets, calculate, calculateStarsFromUah, cashbackTinerexTenths, quote, refreshPrices } from './rates.js';
import { bot, notifyAdminOrder, notifyAdminCase, notifyAdminCaseWithdrawal, startBot } from './bot.js';
import { startSupportBot } from './support.js';
import { queueSheetSync, startSheetSync } from './sheets.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
// The local showcase uses a fake bot token and a loopback-only demo identity.
// Production requests still require Telegram's signed initData on every API call.
app.get('/', (req, res, next) => {
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (process.env.LOCAL_PREVIEW !== '1' || process.env.BOT_TOKEN !== '123456:previewtoken' || !loopback || !['localhost', '127.0.0.1'].includes(req.hostname)) return next();
  const existing = new URLSearchParams(String(req.query.dev_init_data || ''));
  const issuedAt = Number(existing.get('auth_date'));
  const userId = Number(process.env.ADMIN_CHAT_ID);
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN).digest();
  const existingHash = existing.get('hash');
  existing.delete('hash');
  const existingCheck = [...existing.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const validHash = /^[0-9a-f]{64}$/i.test(existingHash || '') && crypto.timingSafeEqual(crypto.createHmac('sha256', secret).update(existingCheck).digest(), Buffer.from(existingHash, 'hex'));
  let existingUserId = null;
  try { existingUserId = JSON.parse(existing.get('user') || 'null')?.id; } catch {}
  if (validHash && existingUserId === userId && Number.isSafeInteger(issuedAt) && Math.abs(Date.now() / 1000 - issuedAt) < 3600) return next();
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: 'local-preview',
    user: JSON.stringify({ id: userId, first_name: 'Demo', username: 'demo_user' })
  });
  const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  params.set('hash', crypto.createHmac('sha256', secret).update(checkString).digest('hex'));
  res.redirect(302, `/?dev_init_data=${encodeURIComponent(params.toString())}`);
});
app.use(express.static('public', { index: 'index.html' }));
const uploadDir = path.resolve('./uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const defaultCard = process.env.MY_BANK_CARD?.trim();
const currentCard = () => db.prepare('SELECT value FROM settings WHERE key=?').get('bank_card')?.value || defaultCard;
if (!currentCard()) throw new Error('MY_BANK_CARD is required for initial setup');
app.get('/promo-images/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = Number.isSafeInteger(id) ? db.prepare('SELECT image_path,active FROM promos WHERE id=?').get(id) : null;
  if (!row?.active || !row.image_path || !fs.existsSync(row.image_path)) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=300');
  res.sendFile(path.resolve(row.image_path));
});
const minOrder = Number(process.env.MIN_ORDER_UAH ?? 100);
if (!Number.isFinite(minOrder) || minOrder <= 0) throw new Error('Invalid MIN_ORDER_UAH');
const boxEnabled = process.env.BOX_ENABLED === '1';
const supportUsername = (process.env.SUPPORT_USERNAME || 'TinerexSupportBot').replace(/^@/, '');
if (!/^[A-Za-z0-9_]{5,32}$/.test(supportUsername)) throw new Error('Invalid SUPPORT_USERNAME');

function authenticated(req, res, next) {
  try {
    const initData = req.get('X-Telegram-Init-Data');
    if (!initData || initData.length > 8192) throw new Error('Missing initData');
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    const authDate = Number(params.get('auth_date'));
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash) || !Number.isSafeInteger(authDate) || Math.abs(Date.now() / 1000 - authDate) > 86400) throw new Error('Invalid initData');
    params.delete('hash');
    const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN).digest();
    const digest = crypto.createHmac('sha256', secret).update(checkString).digest();
    if (!crypto.timingSafeEqual(digest, Buffer.from(hash, 'hex'))) throw new Error('Bad signature');
    const tg = JSON.parse(params.get('user') || 'null');
    if (!tg || !Number.isSafeInteger(tg.id) || tg.id <= 0) throw new Error('Missing user');
    req.user = upsertUser(tg, params.get('start_param') || '');
    next();
  } catch { res.status(401).json({ error: 'Telegram authorization failed. Open inside Telegram.' }); }
}
app.use('/api', authenticated);
const adminUserIds = new Set(['6088315974', '1246079025']);
const isAdmin = req => adminUserIds.has(String(req.user.tg_id));
const promoRow = id => Number.isSafeInteger(id) && id > 0 ? db.prepare('SELECT * FROM promos WHERE id=?').get(id) : null;
const publicPromo = row => ({ id: row.id, title: row.title, description: row.description, cta: row.cta, target: row.target, active: Boolean(row.active), position: row.position, imageUrl: row.image_path ? `/promo-images/${row.id}` : null });
const validPromoTarget = target => ['home','stars','crypto','box','account'].includes(target) || /^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:[/?#][^\s]*)?$/.test(target);
const networkFor = { DOGS: 'TON', GRAM: 'TON', TRUMP: 'SOL', DASH: 'DASH' };
function validRecipient(asset, network, recipient) {
  if (asset === 'STARS') return network === 'TELEGRAM' && /^@[A-Za-z0-9_]{5,32}$/.test(recipient);
  if (asset === 'USDT') {
    if (network === 'TRC20') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(recipient);
    if (network === 'BEP20') return /^0x[a-fA-F0-9]{40}$/.test(recipient);
    if (network === 'TON') return /^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/.test(recipient);
    return false;
  }
  return network === networkFor[asset] && recipient.length >= 3 && recipient.length <= 200;
}
app.get('/api/bootstrap', (req, res) => {
  const user = db.prepare('SELECT tg_id, username, first_name, referrer_id, florcoin_balance_tenths FROM users WHERE tg_id=?').get(req.user.tg_id);
  const invited = db.prepare('SELECT COUNT(*) AS count FROM users WHERE referrer_id=?').get(req.user.tg_id).count;
  const orders = db.prepare('SELECT id,public_code,asset,network,uah_amount,crypto_amount,cashback_florcoin_tenths,recipient,card_number,status,created_at FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.user.tg_id);
  res.json({ user, invited, orders, rewardPending: pendingCashbackRewards(req.user.tg_id), rates: quote(), availability: adminAvailability(), case: caseStatus(req.user.tg_id), boxEnabled, isAdmin: isAdmin(req), card: currentCard(), botUsername: process.env.BOT_USERNAME || '', supportUsername, minOrder });
});
app.get('/api/rates', (_req, res) => res.json(quote()));
app.get('/api/stars/quote', (req, res) => {
  const uahAmount = Number(req.query.uah);
  try { res.json(calculateStarsFromUah(uahAmount)); }
  catch (error) { res.status(error.message === 'Stars rate unavailable' ? 503 : 400).json({ error: error.message === 'Stars rate unavailable' ? 'Курс Stars пока не задан администратором.' : 'Введите сумму от 1 до 10 000 000 UAH.' }); }
});
app.get('/api/crypto/quote', (req, res) => {
  const asset = String(req.query.asset || ''), uahAmount = Number(req.query.uah);
  if (!assets.includes(asset) || !Number.isFinite(uahAmount) || uahAmount <= 0 || uahAmount > 10000000) return res.status(400).json({ error: 'Проверьте актив и сумму в UAH.' });
  try { const rates = quote(); res.json({ asset, uahAmount, cryptoAmount: calculate(asset,uahAmount), cashbackTinerex: cashbackTinerexTenths(uahAmount, rates.cashbackPercent) / 10 }); }
  catch { res.status(503).json({ error: 'Курс временно недоступен.' }); }
});
app.post('/api/orders', (req, res) => {
  if (req.user.reputation === 'blocked') return res.status(403).json({ error: 'Создание новых заявок для этого аккаунта недоступно. Свяжитесь с поддержкой.' });
  const asset = String(req.body.asset || '');
  const rawUah = String(req.body.uahAmount ?? '');
  const uahAmount = Number(rawUah);
  const recipient = String(req.body.recipient || '').trim();
  const network = String(req.body.network || '');
  if (!(assets.includes(asset) || asset === 'STARS') || !/^(?:\d+)(?:\.\d{1,2})?$/.test(rawUah) || !Number.isFinite(uahAmount) || uahAmount <= 0 || (asset !== 'STARS' && uahAmount < minOrder) || uahAmount > 10000000 || !validRecipient(asset, network, recipient)) return res.status(400).json({ error: asset === 'STARS' ? 'Проверьте сумму и Telegram username получателя (от 5 до 32 символов).' : 'Проверьте актив, сеть, сумму в UAH и адрес кошелька.' });
  try {
    const rates = quote();
    const cryptoAmount = asset === 'STARS' ? calculateStarsFromUah(uahAmount).stars : calculate(asset, uahAmount);
    if (asset === 'STARS' && cryptoAmount < 50) return res.status(400).json({ error: 'Минимум 50 Stars. Увеличьте сумму.' });
    if (!(cryptoAmount > 0)) return res.status(400).json({ error: 'Сумма слишком мала для выбранного актива.' });
    const expected = Number(req.body.expectedCryptoAmount);
    if (!Number.isFinite(expected) || (asset === 'STARS' ? expected !== cryptoAmount : Math.abs(expected - cryptoAmount) > Math.max(1e-8, cryptoAmount * 1e-9))) return res.status(409).json({ error: 'Курс изменился. Вернитесь к расчёту и проверьте новое количество.' });
    const cashbackTenths = cashbackTinerexTenths(uahAmount, rates.cashbackPercent);
    const order = createOrder({ userId:req.user.tg_id, asset, network, uahAmount, cryptoAmount, cashbackTenths, recipient, card:currentCard() });
    queueSheetSync();
    res.status(201).json({ order });
  } catch (error) { res.status(error.message === 'CUSTOMER_BLOCKED' ? 403 : 503).json({ error: error.message === 'CUSTOMER_BLOCKED' ? 'Создание новых заявок для этого аккаунта недоступно. Свяжитесь с поддержкой.' : error.message === 'Rate unavailable' ? 'Курс временно недоступен.' : 'Не удалось создать заявку.' }); }
});
app.post('/api/orders/:id/reward-seen', (req,res) => {
  const id=Number(req.params.id);
  const order=Number.isSafeInteger(id) ? getOrder(id) : null;
  if (!order || order.user_id !== req.user.tg_id || order.status !== 'completed' || !order.cashback_rewarded) return res.status(404).json({error:'Награда недоступна.'});
  acknowledgeCashbackReward(id,req.user.tg_id);
  res.json({ok:true});
});
app.get('/api/cases/daily', (req, res) => res.json(caseStatus(req.user.tg_id)));
app.post('/api/cases/open', async (req, res) => {
  if (!boxEnabled) return res.status(503).json({ error: 'Бокс временно недоступен.' });
  const requestId = String(req.body.requestId || '');
  const boxId = String(req.body.boxId || 'daily');
  if (!/^[0-9a-f-]{36}$/i.test(requestId) || !caseIds.includes(boxId)) return res.status(400).json({ error: 'Некорректный бокс или ID открытия.' });
  const result = openCase(req.user.tg_id, requestId, boxId);
  if (!result) return res.status(409).json({ error: boxId === 'daily' ? 'Бесплатное открытие уже использовано. Дождитесь следующего или пригласите друга.' : 'Недостаточно Tinerex для этого бокса.' });
  res.json(result);
});
app.post('/api/cases/:id/wallet', async (req,res) => {
  const id = Number(req.params.id), address = String(req.body.address || '').trim();
  if (!Number.isSafeInteger(id) || !/^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/.test(address)) return res.status(400).json({ error: 'Введите корректный адрес кошелька TON.' });
  const opening = setCaseWallet(id,req.user.tg_id,address);
  if (!opening) return res.status(409).json({ error: 'Адрес уже указан или приз недоступен.' });
  try { await notifyAdminCase(opening); }
  catch (error) { console.warn('Case notification failed:',error.message); }
  res.json({ opening, status: caseStatus(req.user.tg_id) });
});
app.post('/api/cases/withdraw', async (req,res) => {
  const asset = String(req.body.asset || '').toUpperCase();
  const address = String(req.body.address || '').trim();
  if (!caseAssets.includes(asset) || !/^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/.test(address)) return res.status(400).json({ error: 'Укажите актив и корректный TON-адрес.' });
  const withdrawal = requestCaseWithdrawal(req.user.tg_id,asset,address);
  if (!withdrawal) return res.status(409).json({ error: `Баланс меньше минимальной суммы вывода ${caseMinimums()[asset]} ${asset}.` });
  try { await notifyAdminCaseWithdrawal(withdrawal); }
  catch (error) { console.warn('Case withdrawal notification failed:',error.message); }
  res.status(201).json({ withdrawal: { ...withdrawal, amount: tokenAmount(withdrawal.amount_units) }, status: caseStatus(req.user.tg_id) });
});
app.post('/api/admin/rate', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const rate = Number(req.body.usdUahRate);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) return res.status(400).json({ error: 'Введите корректный курс UAH за 1 USDT.' });
  setSetting('usd_uah_rate', rate);
  res.json({ rates: quote() });
});
app.post('/api/admin/availability', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  if (typeof req.body.online !== 'boolean') return res.status(400).json({ error: 'Укажите статус администратора.' });
  res.json({ availability: setAdminAvailability(req.body.online) });
});
app.post('/api/admin/card', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const raw = String(req.body.card || '').trim();
  if (!/^[\d\s-]{16,32}$/.test(raw)) return res.status(400).json({ error: 'Введите номер карты: 16–19 цифр.' });
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d{16,19}$/.test(digits)) return res.status(400).json({ error: 'Введите номер карты: 16–19 цифр.' });
  const card = digits.match(/.{1,4}/g).join(' ');
  setSetting('bank_card', card);
  res.json({ card });
});
function validatedPromo(body) {
  const title = String(body.title || '').trim();
  const description = String(body.description || '').trim();
  const cta = String(body.cta || 'Подробнее').trim();
  const target = String(body.target || 'home').trim();
  const position = Number(body.position ?? 0);
  if (!title || title.length > 70 || !description || description.length > 180 || !cta || cta.length > 25 || !validPromoTarget(target) || !Number.isSafeInteger(position) || position < -1000 || position > 1000) return null;
  return { title, description, cta, target, position };
}
app.post('/api/admin/promos', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const data = validatedPromo(req.body);
  if (!data) return res.status(400).json({ error: 'Проверьте заголовок, текст, кнопку, ссылку и порядок баннера.' });
  const info = db.prepare('INSERT INTO promos(title,description,cta,target,position) VALUES (?,?,?,?,?)').run(data.title, data.description, data.cta, data.target, data.position);
  res.status(201).json({ promo: publicPromo(promoRow(Number(info.lastInsertRowid))) });
});
app.patch('/api/admin/promos/:id', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const row = promoRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Баннер не найден.' });
  const data = validatedPromo(req.body);
  if (!data || typeof req.body.active !== 'boolean') return res.status(400).json({ error: 'Проверьте данные баннера.' });
  db.prepare('UPDATE promos SET title=?,description=?,cta=?,target=?,position=?,active=? WHERE id=?').run(data.title, data.description, data.cta, data.target, data.position, Number(req.body.active), row.id);
  res.json({ promo: publicPromo(promoRow(row.id)) });
});
app.post('/api/admin/pricing', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const cashbackPercent = Number(req.body.cashbackPercent);
  if (!Number.isFinite(cashbackPercent) || cashbackPercent < 0 || cashbackPercent >= 50) return res.status(400).json({ error: 'Проверьте процент кешбэка.' });
  setSetting('cashback_percent', cashbackPercent);
  res.json({ rates: quote() });
});
app.post('/api/admin/case-costs', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const values = Object.fromEntries(paidCaseIds.map(id => [id, Number(req.body[id])]));
  if (paidCaseIds.some(id => !Number.isSafeInteger(values[id]) || values[id] <= 0 || values[id] > 1000000)) return res.status(400).json({ error: 'Укажите целые цены боксов от 1 до 1 000 000 Tinerex.' });
  db.transaction(() => { for (const id of paidCaseIds) setSetting(`case_cost_${id}`, values[id]); })();
  res.json({ costs: caseStatus(req.user.tg_id).case_costs_tenths });
});
app.post('/api/admin/case-minimums', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const amounts = Object.fromEntries(caseAssets.map(asset => [asset, String(req.body[asset] ?? '').trim()]));
  if (caseAssets.some(asset => !tokenUnits(amounts[asset]))) return res.status(400).json({ error: 'Укажите положительные минималки с точностью до 6 знаков.' });
  db.transaction(() => { for (const asset of caseAssets) setSetting(`case_min_${asset}`,amounts[asset]); })();
  res.json({ minimums: caseMinimums() });
});
app.post('/api/admin/case-prizes/:boxId', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  if (!setCasePrizePool(req.params.boxId, req.body.prizes)) return res.status(400).json({ error: 'Укажите по одному призу NIKO, DOGS и GRAM; суммы больше нуля, шансы целыми процентами и в сумме 100%.' });
  res.json({ pools: casePrizePools() });
});
app.get('/api/admin/dashboard', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const orders = db.prepare(`SELECT o.id,o.public_code,o.user_id,u.username,o.asset,o.network,o.uah_amount,o.crypto_amount,o.recipient,o.status,o.created_at,
    (o.receipt_path IS NOT NULL) AS has_receipt
    FROM orders o JOIN users u ON u.tg_id=o.user_id WHERE o.status IN ('pending_payment','waiting_admin')
    ORDER BY CASE o.status WHEN 'waiting_admin' THEN 0 ELSE 1 END,o.id DESC LIMIT 100`).all().map(order => ({ ...order, customer:customerStats(order.user_id) }));
  const recentOrders = db.prepare(`SELECT o.id,o.public_code,o.user_id,u.username,o.asset,o.network,o.uah_amount,o.crypto_amount,o.status,o.updated_at
    FROM orders o JOIN users u ON u.tg_id=o.user_id WHERE o.status IN ('completed','rejected')
    ORDER BY o.updated_at DESC,o.id DESC LIMIT 20`).all().map(order => ({ ...order, customer:customerStats(order.user_id) }));
  const prizes = db.prepare(`SELECT c.id,c.user_id,c.prize_asset,c.prize_amount,c.payout_address,c.created_at
    FROM case_openings c WHERE c.status='pending' AND c.payout_address IS NOT NULL ORDER BY c.id DESC LIMIT 100`).all();
  const caseWithdrawals = db.prepare("SELECT id,user_id,asset,amount_units,payout_address,created_at FROM case_withdrawals WHERE status='waiting_admin' ORDER BY id DESC LIMIT 100").all().map(item => ({ ...item, amount: tokenAmount(item.amount_units) }));
  const promos = db.prepare('SELECT * FROM promos ORDER BY position,id').all().map(publicPromo);
  res.json({ orders, recentOrders, prizes, caseWithdrawals, promos, rates: quote(), availability: adminAvailability(), card: currentCard(), caseCosts: caseStatus(req.user.tg_id).case_costs_tenths, caseMinimums: caseMinimums(), casePrizePools: casePrizePools() });
});
app.get('/api/admin/orders/by-code/:code', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  if (!/^\d{6}$/.test(req.params.code)) return res.status(400).json({ error: 'Введите шестизначный номер заявки.' });
  const order = db.prepare(`SELECT o.id,o.public_code,o.user_id,u.username,o.asset,o.network,o.uah_amount,o.crypto_amount,o.recipient,o.status,o.created_at,
    (o.receipt_path IS NOT NULL) AS has_receipt FROM orders o JOIN users u ON u.tg_id=o.user_id WHERE o.public_code=?`).get(req.params.code);
  if (!order) return res.status(404).json({ error: 'Заявка с таким номером не найдена.' });
  res.json({ order: { ...order, customer:customerStats(order.user_id) } });
});
app.patch('/api/admin/users/:tgId/reputation', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  if (!/^\d{1,20}$/.test(req.params.tgId) || !['neutral','trusted','watch','blocked'].includes(req.body.reputation) || typeof req.body.note !== 'string' || req.body.note.length > 300) return res.status(400).json({ error: 'Проверьте репутацию и примечание (до 300 символов).' });
  const customer = setCustomerReputation(req.params.tgId, req.body.reputation, req.body.note.trim());
  if (!customer) return res.status(404).json({ error: 'Клиент не найден.' });
  res.json({ customer });
});
app.get('/api/admin/orders/:id/receipt', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const order = getOrder(Number(req.params.id));
  if (!order?.receipt_path || !fs.existsSync(order.receipt_path)) return res.status(404).json({ error: 'Чек не найден.' });
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.resolve(order.receipt_path));
});
app.post('/api/admin/orders/:id/:action', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const id = Number(req.params.id);
  const action = req.params.action;
  if (!Number.isSafeInteger(id) || !['complete','reject'].includes(action)) return res.status(400).json({ error: 'Некорректное действие.' });
  const current = getOrder(id);
  if (action === 'complete' && current?.status === 'pending_payment' && req.body.verifiedPayment !== true) return res.status(400).json({ error: 'Сначала подтвердите поступление оплаты.' });
  const order = action === 'complete' ? completeOrder(id, true) : rejectOrder(id, true);
  if (!order) return res.status(409).json({ error: 'Заявка уже обработана.' });
  queueSheetSync();
  try { await bot.api.sendMessage(order.user_id, action === 'complete' ? `Заявка #${order.public_code || order.id} выполнена. ${order.crypto_amount} ${order.asset} ${order.asset === 'STARS' ? `куплены для ${order.recipient}` : `отправлено вручную в сети ${order.network || 'не указана'}`}. Откройте TinerEX и проверьте бонусный баланс.` : `Заявка #${order.public_code || order.id} отклонена. Свяжитесь с поддержкой.`); }
  catch (error) { console.warn('Could not notify customer:', error.message); }
  res.json({ order });
});
app.post('/api/admin/cases/:id/deliver', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(400).json({ error: 'Некорректный ID.' });
  const changed = db.prepare("UPDATE case_openings SET status='delivered' WHERE id=? AND status='pending' AND payout_address IS NOT NULL").run(id);
  if (!changed.changes) return res.status(409).json({ error: 'Приз уже обработан.' });
  const prize = db.prepare('SELECT * FROM case_openings WHERE id=?').get(id);
  try { await bot.api.sendMessage(prize.user_id, `Приз бокса #${prize.id}: ${prize.prize_amount} ${prize.prize_asset} отправлен.`); }
  catch (error) { console.warn('Could not notify customer:', error.message); }
  res.json({ prize });
});
app.post('/api/admin/case-withdrawals/:id/:action', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const id = Number(req.params.id), action = req.params.action;
  if (!Number.isSafeInteger(id) || !['delivered','rejected'].includes(action)) return res.status(400).json({ error: 'Некорректное действие.' });
  const withdrawal = finishCaseWithdrawal(id,action);
  if (!withdrawal) return res.status(409).json({ error: 'Вывод уже обработан.' });
  try { await bot.api.sendMessage(withdrawal.user_id, action === 'delivered' ? `Вывод #${id}: ${tokenAmount(withdrawal.amount_units)} ${withdrawal.asset} отправлен.` : `Вывод #${id} отклонён. ${tokenAmount(withdrawal.amount_units)} ${withdrawal.asset} возвращены на бонусный баланс.`); }
  catch (error) { console.warn('Could not notify customer:',error.message); }
  res.json({ withdrawal: { ...withdrawal, amount: tokenAmount(withdrawal.amount_units) } });
});
const receiptUpload = multer({
  storage: multer.diskStorage({ destination: uploadDir, filename: (_req, _file, cb) => cb(null, crypto.randomUUID()) }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
}).single('receipt');
function validImage(filePath) {
  const header = Buffer.alloc(12);
  const fd = fs.openSync(filePath, 'r');
  try { fs.readSync(fd, header, 0, 12, 0); } finally { fs.closeSync(fd); }
  return header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) || header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) || (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP');
}
const promoDir = path.join(uploadDir, 'promos');
fs.mkdirSync(promoDir, { recursive: true });
const promoUpload = multer({
  storage: multer.diskStorage({ destination: promoDir, filename: (_req, _file, cb) => cb(null, crypto.randomUUID()) }),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
}).single('image');
app.post('/api/admin/promos/:id/image', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Недоступно.' });
  const row = promoRow(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Баннер не найден.' });
  promoUpload(req, res, error => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Изображение должно быть JPG, PNG или WebP до 3 МБ.' });
    if (!req.file) return res.status(400).json({ error: 'Выберите изображение.' });
    if (!validImage(req.file.path)) { fs.unlinkSync(req.file.path); return res.status(400).json({ error: 'Некорректное изображение.' }); }
    db.prepare('UPDATE promos SET image_path=? WHERE id=?').run(req.file.path, row.id);
    res.json({ promo: publicPromo(promoRow(row.id)) });
  });
});
app.post('/api/orders/:id/receipt', (req, res) => {
  const id = Number(req.params.id);
  const order = Number.isSafeInteger(id) ? getOrder(id) : null;
  if (!order || order.user_id !== req.user.tg_id || order.status !== 'pending_payment') return res.status(404).json({ error: 'Заявка недоступна.' });
  receiptUpload(req, res, async error => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Чек должен быть изображением до 5 МБ.' });
    if (!req.file) return res.status(400).json({ error: 'Выберите фото чека (JPG, PNG или WebP).' });
    try {
      if (!validImage(req.file.path)) throw new Error('Invalid image');
      const updated = markPaid(id, req.user.tg_id, req.file.path);
      if (!updated) throw new Error('Already submitted');
      queueSheetSync();
      try { await notifyAdminOrder(updated); }
      catch (notifyError) { console.error('Admin notification failed; order remains waiting_admin:', notifyError); return res.status(202).json({ order: updated, warning: 'Чек принят, но уведомление администратору не доставлено. Свяжитесь с поддержкой.' }); }
      res.json({ order: updated });
    } catch (uploadError) {
      if (fs.existsSync(req.file.path) && getOrder(id)?.receipt_path !== req.file.path) fs.unlinkSync(req.file.path);
      res.status(400).json({ error: uploadError.message === 'Invalid image' ? 'Некорректный файл изображения.' : 'Чек уже отправлен.' });
    }
  });
});
app.use((error, _req, res, _next) => { console.error(error); res.status(500).json({ error: 'Ошибка сервера.' }); });

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`TinerEX listening on http://localhost:${port}`));
startSheetSync();
refreshPrices();
setInterval(refreshPrices, 3 * 60 * 1000).unref();
startBot().catch(error => console.error('Bot startup failed:', error));
startSupportBot().catch(error => console.error('Support bot startup failed:', error));
