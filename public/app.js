const tg = window.Telegram?.WebApp;
const apiBase = (window.TINEREX_API_BASE || '').replace(/\/$/, '');
const pagesMode = Boolean(apiBase);
const APP_RELEASE = '20261222-rewards2';
const localInitData = ['localhost', '127.0.0.1'].includes(location.hostname) ? new URLSearchParams(location.search).get('dev_init_data') : null;
const $ = id => document.getElementById(id);
const profileAvatar = $('avatar');
const profilePhoto = $('avatar-photo');
profilePhoto.addEventListener('load', () => profileAvatar.classList.add('has-photo'));
profilePhoto.addEventListener('error', () => { profilePhoto.dataset.failedSrc = profilePhoto.getAttribute('src') || ''; profileAvatar.classList.remove('has-photo'); });
function telegramPhotoUrl(userId) {
  try {
    const user = JSON.parse(new URLSearchParams(tg?.initData || '').get('user') || 'null');
    if (String(user?.id) !== String(userId) || !user.photo_url) return '';
    const url = new URL(user.photo_url);
    return url.protocol === 'https:' && url.href.length <= 2048 ? url.href : '';
  } catch { return ''; }
}
let state = null;
let maintenanceActive = false;
let asset = 'USDT';
let quoteMode = 'uah';
let starsQuoteMode = 'uah';
let starsExactQuote=null, starsQuoteTimer, starsQuoteFlight=null;
function starsQuoteKey() { return `${starsQuoteMode}:${$('stars-uah-input').value.trim()}:${state?.rates?.sellUsdUah}:${state?.rates?.starsFeeUah}:${state?.rates?.starsUsdtPerStar}`; }
async function loadExactStarsQuote() {
  const key=starsQuoteKey();
  if (starsExactQuote?.key===key && starsExactQuote.until>Date.now()) return starsExactQuote.value;
  if (starsQuoteFlight?.key===key) return starsQuoteFlight.promise;
  const mode=starsQuoteMode;
  const value=mode==='stars' ? Number($('stars-uah-input').value.replace(/\s/g,'')) : parseUah($('stars-uah-input').value);
  const promise=api(`/stars/quote?${mode==='stars'?'stars':'uah'}=${encodeURIComponent(value)}`).then(quote=>{
    if (key===starsQuoteKey()) { starsExactQuote={key,value:quote,until:Date.now()+90000}; updateStarsQuote(); }
    return quote;
  }).catch(error=>{if(key===starsQuoteKey()){$('stars-note').textContent=error.message;} throw error;}).finally(()=>{if(starsQuoteFlight?.key===key) starsQuoteFlight=null;});
  starsQuoteFlight={key,promise};
  return promise;
}
let cachedRatesPending = false;
let flow = 'home';
let activeOrder = null;
let resumeCandidates = null;
let resumePromptDone = false;
let resumeOrder = null;
let previewUrl = null;
let pendingQuote = null;
let boxOpening = null;
let boxActiveId = null;
let boxAnimationFinished = false;
let boxRevealTimer = null;
let boxLoadTimer = null;
let boxFallbackTimer = null;
let boxRequestPending = false;
let boxSceneReady = false;
let boxSceneFailed = false;
let boxSceneStarted = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lowPowerMode = reducedMotion.matches;
document.body.classList.toggle('low-power', lowPowerMode);
const caseAudio = new window.TinerCaseAudio();
let boxMuted = false;
try { boxMuted = localStorage.getItem('tinerex-box-muted') === '1'; } catch {}
caseAudio.setMuted(boxMuted);
let selectedBoxId = 'daily';
let caseServerTimestamp = null;
let caseClockOffsetMs = 0;
let selectedWithdrawalAsset = null;
let rewardActive = null;
const rewardQueue = [];
let adminReceiptUrl = null;
const fixedNetworks = { GRAM:'TON' };
const manualPriceAssets = ['GRAM'];
const labels = { pending_payment: 'Ожидает оплаты', waiting_admin: 'На проверке', completed: 'Выполнена', rejected: 'Отклонена' };
const fmt = (n, digits = 2) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const fmtRate = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 10 });
const fmtGram = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 9 });
const fmtCrypto = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 8 });
const fmtTinerex = n => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 1 });
function readCachedRates() {
  try {
    const saved=JSON.parse(localStorage.getItem('tinerex-rates-cache') || 'null');
    return saved && Date.now()>=saved.savedAt && Date.now()-saved.savedAt<180000 && saved.rates?.starsPricingVersion===3 && saved.rates?.sellUsdUah>0 && ['USDT','GRAM'].every(asset=>saved.rates?.prices?.[asset]?.usd_price>0) ? saved.rates : null;
  } catch { return null; }
}
const boxNames = { daily:'Сияние', spark:'Искра', pulse:'Импульс', legend:'Аврора', crown:'Корона' };
const paidBoxIds = ['spark','pulse','legend','crown'];
const prizeAssets = ['NIKO','DOGS','GRAM'];
const activePrizeAssets = ['GRAM'];
const prizeIcons = window.TINEREX_PRIZE_ICONS || {};
// Render the active prize immediately; historical balances retain their original assets.
const casePrizePools = Object.fromEntries(Object.keys(boxNames).map(id=>[id,activePrizeAssets.map(asset=>({asset}))]));
const upcomingGifts = [
  ['rocket','Ракета'],['cake','Торт'],['champagne','Шампанское'],['bear','Медведь'],
  ['diamond','Бриллиант'],['heart','Сердце'],['ring','Кольцо'],
  ['rose','Роза'],['giftbox','Подарочная коробка'],['bouquet','Букет'],['cup','Кубок']
];
const prizeAmount = value => Number(value || 0).toLocaleString('ru-RU',{maximumFractionDigits:6});
function setBoxRevealPrize(asset,giftId) { const image=$('box-reveal-coin-image'); image.src=giftId?`./assets/gifts/${giftId}.webp`:prizeIcons[asset] || prizeIcons.GRAM; image.alt=giftId?'Подарок Telegram':`Монета ${asset}`; $('box-reveal').classList.toggle('is-gift',Boolean(giftId)); }
const prizeDate = value => { const date=new Date(value); if (!value || Number.isNaN(date.getTime())) return null; const parts=Object.fromEntries(new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(date).map(part=>[part.type,part.value])); return `${parts.day}.${parts.month}.${parts.year} (${parts.hour}:${parts.minute})`; };
function parseUah(raw) { const cleaned = raw.trim().replace(/[\s\u00a0\u202f]/g,''); if (!/^\d+(?:[.,]\d{0,2})?$/.test(cleaned)) return null; const value = Number(cleaned.replace(',','.')); return Number.isFinite(value) && value > 0 && value <= 10000000 ? value : null; }
function parseCoins(raw) { const cleaned=raw.trim().replace(/[\s\u00a0\u202f]/g,''); if (!/^\d+(?:[.,]\d{0,8})?$/.test(cleaned)) return null; const value=Number(cleaned.replace(',','.')); return Number.isFinite(value) && value>0 && value<=10000000000 ? value : null; }
function notice(message, error = false) { if(maintenanceActive)return; window.tinerHaptic?.(error?'error':'success'); const el = $('notice'); el.textContent = message; el.classList.toggle('error', error); showOverlay(el); clearTimeout(el.noticeTimer); el.noticeTimer=setTimeout(()=>hideOverlay(el),4600); }
function showOverlay(element) {
  clearTimeout(element.hideTimer);
  if (element.openFrame) cancelAnimationFrame(element.openFrame);
  element.classList.remove('is-open');
  element.classList.remove('hidden');
  // Apply the off-screen position before starting the transition.
  element.getBoundingClientRect();
  element.openFrame = requestAnimationFrame(() => { element.classList.add('is-open'); element.openFrame = null; });
}
function hideOverlay(element, after) {
  if (element.openFrame) cancelAnimationFrame(element.openFrame);
  element.openFrame = null;
  element.classList.remove('is-open');
  clearTimeout(element.hideTimer);
  element.hideTimer = setTimeout(() => { if (!element.classList.contains('is-open')) { element.classList.add('hidden'); after?.(); } }, 400);
}
let accountSheetReturnFocus = null;
function setupAccountSheets() {
  const content = $('account-sheet-content');
  const sections = {
    inventory: [$('gift-inventory')],
    bonuses: [document.querySelector('#account-tab .bonus-wallet')],
    referrals: [$('referral-card')],
    history: [document.querySelector('#account-tab .history-head'), $('history')],
    winnings: [document.querySelector('#account-tab .box-history-panel')]
  };
  for (const [name,nodes] of Object.entries(sections)) {
    const pane=document.createElement('div'); pane.className='account-sheet-pane hidden'; pane.dataset.pane=name;
    pane.append(...nodes); content.append(pane);
  }
}
function openAccountSheet(name) {
  const titles={inventory:'Инвентарь',bonuses:'Баланс криптовалюты',referrals:'Рефералы',history:'История заявок',winnings:'История моих выигрышей'};
  if (!titles[name]) return;
  accountSheetReturnFocus=document.activeElement;
  $('account-sheet-title').textContent=titles[name];
  $('account-sheet').dataset.section=name;
  document.querySelectorAll('.account-sheet-pane').forEach(pane=>pane.classList.toggle('hidden',pane.dataset.pane!==name));
  document.body.classList.add('sheet-open');
  showOverlay($('account-sheet'));
  $('account-sheet').querySelector('.sheet-panel').scrollTop=0;
  $('account-sheet-close').focus();
  if(name==='inventory') renderInventory(state?.case);
}
function closeAccountSheet() {
  if ($('account-sheet').classList.contains('hidden')) return;
  hideOverlay($('account-sheet'),()=>{document.body.classList.remove('sheet-open'); accountSheetReturnFocus?.focus?.();});
}
async function api(path, options = {}) {
  const { suppressWarning = false, ...requestOptions } = options;
  const response = await fetch(apiBase + '/api' + path, { ...requestOptions, headers: { 'X-Telegram-Init-Data': tg?.initData || localInitData || '', ...(requestOptions.headers || {}) } });
  const data = await response.json().catch(() => { throw Object.assign(new Error('Сервер вернул неполный ответ.'), { status: response.status }); });
  if(data.code==='MAINTENANCE')setMaintenanceScreen(true);
  if(path==='/maintenance'||path==='/session')setMaintenanceScreen(data.maintenance===true&&!data.allowed&&!data.isAdmin);
  if (!response.ok) throw Object.assign(new Error(data.error || 'Ошибка запроса'), { status: response.status, code:data.code });
  if(data.release && data.release!==APP_RELEASE) throw new Error('Опубликовано обновление TinerEX. Закройте приложение и откройте заново.');
  if (data.warning && !suppressWarning) notice(data.warning, true);
  return data;
}
function promoUnit(selectedAsset) {const promo=state?.rates?.promo?.[selectedAsset];return promo?.priceUah>0?promo.priceUah:0;}
function calculateQuote(selectedAsset, amount) {
  const rate = state?.rates;
  if (!amount || !(rate?.sellUsdUah > 0)) return null;
  if (selectedAsset === 'STARS') return Math.floor((amount-(rate.starsFeeUah || 0)) / (promoUnit('STARS') || rate.sellUsdUah * rate.starsUsdtPerStar));
  const current = rate.prices?.[selectedAsset];
  const price = current?.stale ? null : current?.usd_price;
  if (promoUnit(selectedAsset)) return Math.floor((amount / promoUnit(selectedAsset)) * 1e8 + 1e-6) / 1e8;
  return price > 0 ? Math.floor((amount / rate.sellUsdUah / price) * 1e8 + 1e-6) / 1e8 : null;
}
function starsRange() {const limit=state?.rates?.limits?.STARS;return {min:Math.max(50,Number(limit?.minCoin)||50),max:Math.min(10000000,Number(limit?.maxCoin)||10000000)};}
function purchaseRange(selectedAsset=asset) { return state?.rates?.limits?.[selectedAsset] || {minCoin:0.00000001,maxCoin:10000000000}; }
function purchaseRangeText(selectedAsset=asset) {const range=purchaseRange(selectedAsset);return `${selectedAsset}: от ${fmtCrypto(range.minCoin)} до ${fmtCrypto(range.maxCoin)} ${selectedAsset}.`;}
function coinInputValue(value) {return Number(value).toFixed(8).replace(/0+$/,'').replace(/\.$/,'');}
function currentCryptoDraft() {
  const current=state?.rates.prices?.[asset];
  const price=current?.stale ? null : current?.usd_price, uahRate=state?.rates.sellUsdUah;
  if (!(price>0) || !(uahRate>0)) return null;
  if (quoteMode==='coin') {
    const desiredCryptoAmount=$('amount').value.trim().replace(/[\s\u00a0\u202f]/g,'').replace(',','.').replace(/\.$/,'');
    const cryptoAmount=parseCoins($('amount').value);
    if (!cryptoAmount) return null;
    const uahAmount=promoUnit(asset) ? Math.ceil(cryptoAmount*promoUnit(asset)*100-1e-7)/100 : Math.ceil(cryptoAmount*price*uahRate*100-1e-7)/100;
    return uahAmount>0 && uahAmount<=10000000 ? {uahAmount,cryptoAmount,desiredCryptoAmount} : null;
  }
  const uahAmount=parseUah($('amount').value);
  const cryptoAmount=uahAmount && calculateQuote(asset,uahAmount);
  return cryptoAmount>0 ? {uahAmount,cryptoAmount} : null;
}
function setQuoteMode(nextMode) {
  if (quoteMode===nextMode) return;
  const draft=currentCryptoDraft();
  quoteMode=nextMode;
  $('amount').value=draft ? nextMode==='coin' ? draft.cryptoAmount.toFixed(8).replace(/0+$/,'').replace(/\.$/,'').replace('.',',') : String(draft.uahAmount).replace('.',',') : '';
  updateQuote();
}
function updateQuote() {
  if (!state) return;
  const current = state.rates.prices[asset];
  const price = current?.stale ? null : current?.usd_price;
  const draft=currentCryptoDraft();
  $('minimum').textContent=purchaseRangeText();
  $('crypto-title-asset').textContent=asset;
  $('rate-label').textContent=`Цена за 1 ${asset}`;
  const uahPerCoin=price*state.rates.sellUsdUah;
  $('rate-uah').textContent=price ? `${uahPerCoin<1 ? fmtRate(uahPerCoin) : fmt(uahPerCoin)} ₴` : state.ratesDeferred ? 'Загружаем цену…' : 'Цена недоступна';
  $('rate').textContent=price ? `${cachedRatesPending ? 'Проверяем курс · ' : ''}≈ $${fmtRate(price)} за монету` : state.ratesDeferred ? 'Подождите несколько секунд' : 'Повторите попытку позже';
  $('mode-uah').classList.toggle('active',quoteMode==='uah');
  $('mode-coin').classList.toggle('active',quoteMode==='coin');
  $('mode-uah').setAttribute('aria-pressed',String(quoteMode==='uah'));
  $('mode-coin').setAttribute('aria-pressed',String(quoteMode==='coin'));
  $('mode-coin').textContent=asset;
  $('amount-unit').textContent=quoteMode==='coin'?asset:'UAH';
  const amountPrompt=quoteMode==='coin'?'Введите количество монет для покупки':'Введите сумму покупки';
  $('amount').placeholder=amountPrompt;
  $('amount').setAttribute('aria-label',amountPrompt);
  $('amount').closest('.crypto-amount-input').classList.toggle('is-empty',!$('amount').value.trim());
  $('receive-label').textContent=quoteMode==='coin'?'К оплате':'Вы получите';
  $('receive').textContent=draft ? quoteMode==='coin' ? `${fmt(draft.uahAmount)} ₴` : `${fmtCrypto(draft.cryptoAmount)} ${asset}` : '—';
}
function currentStarsDraft() {
  const rate=state?.rates;
  if (!(rate?.sellUsdUah>0) || !(rate.starsUsdtPerStar>0)) return null;
  if (starsExactQuote?.key===starsQuoteKey() && starsExactQuote.until>Date.now()) return starsExactQuote.value.available ? starsExactQuote.value : null;
  if (starsQuoteMode==='stars') {
    const raw=$('stars-uah-input').value.trim().replace(/[\s\u00a0\u202f]/g,'');
    if (!/^\d{1,8}$/.test(raw)) return null;
    const stars=Number(raw);
    if (stars<starsRange().min || stars>starsRange().max) return null;
    const uahAmount=Math.round((Math.ceil(stars*(promoUnit('STARS') || rate.sellUsdUah*rate.starsUsdtPerStar)*100-1e-7)/100+(rate.starsFeeUah || 0))*100)/100;
    return uahAmount>0 && uahAmount<=10000000 ? {uahAmount,stars} : null;
  }
  const uahAmount=parseUah($('stars-uah-input').value);
  const stars=uahAmount && calculateQuote('STARS',uahAmount);
  return stars>=starsRange().min && stars<=starsRange().max ? {uahAmount,stars} : null;
}
function setStarsQuoteMode(nextMode) {
  if (starsQuoteMode===nextMode) return;
  const draft=currentStarsDraft();
  starsQuoteMode=nextMode;
  $('stars-uah-input').value=draft ? nextMode==='stars' ? String(draft.stars) : String(draft.uahAmount).replace('.',',') : '';
  updateStarsQuote();
}
function updateStarsQuote() {
  clearTimeout(starsQuoteTimer);
  const input=$('stars-uah-input'),raw=input.value.trim(),draft=currentStarsDraft();
  const byStars=starsQuoteMode==='stars';
  $('stars-mode-uah').classList.toggle('active',!byStars);
  $('stars-mode-stars').classList.toggle('active',byStars);
  $('stars-mode-uah').setAttribute('aria-pressed',String(!byStars));
  $('stars-mode-stars').setAttribute('aria-pressed',String(byStars));
  $('stars-amount-unit').textContent=byStars?'Stars':'UAH';
  $('stars-estimate-label').textContent=byStars?'К оплате':'Вы получите';
  input.setAttribute('aria-label',byStars?'Количество звёзд':'Сумма покупки');
  input.placeholder=byStars?'Введите количество Stars':'Введите сумму покупки';
  input.inputMode=byStars?'numeric':'decimal';
  $('stars-result').textContent=draft ? byStars ? `${fmt(draft.uahAmount)} ₴` : `${draft.stars.toLocaleString('ru-RU')} Stars` : '—';
  $('stars-note').textContent=draft ? `Минимальный заказ — ${starsRange().min} Stars.` : state?.ratesDeferred ? 'Загружаем курс…' : !state?.rates?.sellUsdUah ? 'Курс временно недоступен.' : byStars ? raw ? `Введите целое число от ${starsRange().min} до ${starsRange().max.toLocaleString('ru-RU')} Stars.` : `Минимальный заказ — ${starsRange().min} Stars.` : raw ? `Введите сумму, достаточную для покупки ${starsRange().min} Stars.` : `Минимальный заказ — ${starsRange().min} Stars.`;
  if (state?.rates?.starsPriceSource==='unavailable') $('stars-note').textContent='Цена Fragment временно недоступна. Попробуйте позже.';
  if (draft && !(starsExactQuote?.key===starsQuoteKey() && starsExactQuote.until>Date.now())) {
    starsQuoteTimer=setTimeout(()=>loadExactStarsQuote().catch(()=>{}),400);
  }
}
function showTab(name, { preview = false } = {}) {
  if (name === 'box' && !state?.boxEnabled) return notice('Кейсы скоро вернутся. Пока они недоступны.');
  if (name !== 'admin') closeAdminSheet();
  document.body.classList.toggle('checkout', name === 'exchange' && $('home-view').classList.contains('hidden'));
  document.body.classList.toggle('profile-page', name === 'account');
  document.body.classList.toggle('admin-page', name === 'admin');
  closeAccountSheet();
  $('exchange-tab').classList.toggle('hidden', name !== 'exchange');
  $('box-tab').classList.toggle('hidden', name !== 'box');
  $('account-tab').classList.toggle('hidden', name !== 'account');
  $('admin-tab').classList.toggle('hidden', name !== 'admin');
  $('tab-exchange').classList.toggle('active', name === 'exchange');
  $('tab-box').classList.toggle('active', name === 'box');
  $('tab-account').classList.toggle('active', name === 'account' || name === 'admin');
  if (name !== 'exchange') document.body.classList.remove('stars-mode');
  if (!preview && (name === 'box' || name === 'account') && state) refreshCase().catch(error => notice(error.message,true));
  if (name === 'admin') { refreshAdmin().catch(error => notice(error.message,true)); checkGiftRetries(); }
}
function setupAdminSections() {
  const root = $('admin-tab');
  const backdrop=document.createElement('div');
  backdrop.id='admin-sheet-backdrop';
  backdrop.className='admin-sheet-backdrop hidden';
  backdrop.addEventListener('click',closeAdminSheet);
  document.body.append(backdrop);
  const cards = [...root.children].filter(element => element.classList.contains('glass')&&!element.classList.contains('maintenance-admin'));
  const sections = cards.map(card => {
    const heading = card.querySelector('h2');
    const section = document.createElement('details');
    section.className = 'glass admin-section';
    const summary = document.createElement('summary');
    summary.textContent = heading?.textContent || 'Настройки';
    if (card.querySelector('#admin-orders')) section.id = 'admin-orders-section';
    if (card.querySelector('#admin-prizes')) section.id = 'admin-prizes-section';
    if (card.querySelector('#admin-case-withdrawals')) section.id = 'admin-case-withdrawals-section';
    if (card.querySelector('#admin-promos')) section.id = 'admin-promos-section';
    if (card.querySelector('#gift-retry-list')) section.id='admin-gifts-section';
    const content = document.createElement('div'); content.className = 'admin-section-content';
    while (card.firstChild) content.append(card.firstChild);
    section.append(summary, content);
    summary.addEventListener('click',event=>{
      event.preventDefault();
      if(section.open) closeAdminSheet();
      else openAdminSheet(section);
    });
    card.replaceWith(section);
    return section;
  });
  const anchor = root.querySelector('.page-title');
  for (const section of sections.filter(item => ['admin-orders-section','admin-case-withdrawals-section','admin-prizes-section'].includes(item.id)).reverse()) anchor.after(section);
  // Номер версии скрипта внизу админки: по нему видно, какая копия приложения открыта в Telegram.
  const buildTag=new URL(document.querySelector('script[src*="/app.js"]')?.src || location.href).searchParams.get('v') || 'dev';
  const buildNote=document.createElement('p');buildNote.className='muted admin-build';buildNote.textContent=`Версия приложения: ${buildTag}`;root.append(buildNote);
  anchor.after(root.querySelector('.maintenance-admin'));
  anchor.after($('admin-gifts-section'));
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.body.classList.contains('admin-sheet-open'))closeAdminSheet();});
}
function openAdminSheet(section) {
  closeAdminSheet();
  section.open=true;
  section.setAttribute('role','dialog');
  section.setAttribute('aria-modal','true');
  document.body.classList.add('admin-sheet-open');
  $('admin-sheet-backdrop').classList.remove('hidden');
  section.querySelector('summary').focus();
}
function closeAdminSheet() {
  const section=document.querySelector('#admin-tab > .admin-section[open]');
  if(section) {
    section.open=false;
    section.removeAttribute('role');
    section.removeAttribute('aria-modal');
  }
  document.body.classList.remove('admin-sheet-open');
  $('admin-sheet-backdrop')?.classList.add('hidden');
}
function setupSalesStatsSection() {
  const card=document.createElement('div');card.className='glass';
  card.innerHTML='<h2>Статистика продаж</h2><p class="muted">Завершённые покупки Stars и криптовалюты.</p><div class="sales-periods" role="group" aria-label="Период статистики"><button type="button" data-days="1">24 часа</button><button type="button" data-days="7">7 дней</button><button type="button" data-days="30">30 дней</button><button type="button" data-days="0" aria-pressed="true">Всё время</button></div><p id="sales-stats-status" role="status" class="muted">Откройте раздел, чтобы загрузить статистику.</p><div id="sales-stats-content"></div>';
  $('admin-tab').append(card);
}
// Графики продаж, прибыли и покупателей по дням скрыты по просьбе. Чтобы вернуть, поставьте true.
const SHOW_SALES_CHARTS=false;
let salesStatsDays=0,salesStatsLoading=false;
function profitNote(data) {
  const note=document.createElement('p');note.className='muted';
  note.textContent=`Прибыль ≈ = оплата клиента − закупка (по вашему курсу) − кешбэк, без расходов на подарки из кейсов. Учтено заявок: ${data.profit_known_orders}${data.profit_unknown_orders?`, без данных о закупке: ${data.profit_unknown_orders}`:''}.`;
  return note;
}
function salesChart(series,{title:heading,value,inner,unit='UAH',note}) {
  const points=series?.points||[];
  const wrap=document.createElement('div');wrap.className='sales-chart';
  const title=document.createElement('h3');title.textContent=`${heading} ${series?.unit==='hour'?'по часам':series?.unit==='week'?'по неделям':'по дням'}`;wrap.append(title);
  const hi=Math.max(0,...points.map(value)),lo=Math.min(0,...points.map(value));
  if(!points.length||(hi<=0&&lo>=0)){const empty=document.createElement('p');empty.className='muted';empty.textContent='За этот период данных нет, график пуст.';wrap.append(empty);return wrap;}
  const ns='http://www.w3.org/2000/svg',width=320,height=150,left=4,right=4,top=10,bottom=22,plotW=width-left-right,plotH=height-top-bottom,step=plotW/points.length,barW=Math.max(1.5,step*0.7),range=hi-lo;
  const yOf=amount=>top+plotH*(hi-amount)/range,zero=yOf(0);
  const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('role','img');svg.setAttribute('aria-label',heading);
  const el=(name,attrs)=>{const node=document.createElementNS(ns,name);for(const [key,val] of Object.entries(attrs))node.setAttribute(key,val);return node;};
  svg.append(el('line',{x1:left,x2:width-right,y1:zero,y2:zero,stroke:'#555','stroke-width':1}));
  let peak=0;points.forEach((point,index)=>{if(value(point)>value(points[peak]))peak=index;});
  const dateText=text=>series.unit==='hour'?text:text.slice(5).split('-').reverse().join('.');
  points.forEach((point,index)=>{
    const amount=value(point),x=left+index*step+(step-barW)/2,y1=yOf(Math.max(amount,0)),y2=yOf(Math.min(amount,0)),h=amount===0?0:Math.max(1.5,y2-y1);
    const bar=el('rect',{x:x.toFixed(2),y:(amount<0?zero:zero-h).toFixed(2),width:barW.toFixed(2),height:h.toFixed(2),rx:Math.min(2,barW/2),fill:amount<0?'#ff7a7a':index===peak?'#ffd990':'#e9b85b'});
    const tip=document.createElementNS(ns,'title');tip.textContent=`${dateText(point.label)}: ${fmt(amount)} ${unit} · ${point.count} покупок`;bar.append(tip);svg.append(bar);
    const part=inner?inner(point):0;
    if(part>0){const ih=Math.max(1.5,zero-yOf(part));svg.append(el('rect',{x:x.toFixed(2),y:(zero-ih).toFixed(2),width:barW.toFixed(2),height:ih.toFixed(2),rx:Math.min(2,barW/2),fill:'#fff','fill-opacity':0.85}));}
  });
  for(const [text,anchor,x] of [[points[0].label,'start',left],[points.at(-1).label,'end',width-right]]){const label=el('text',{x,y:height-6,'text-anchor':anchor,fill:'#bbb','font-size':10});label.textContent=dateText(text);svg.append(label);}
  wrap.append(svg);
  const caption=document.createElement('p');caption.className='muted';caption.textContent=`Максимум: ${fmt(hi)} ${unit} · ${dateText(points[peak].label)}${lo<0?`; минимум: ${fmt(lo)} ${unit}`:''}.${note?` ${note}`:''}`;wrap.append(caption);
  return wrap;
}
function setupPurchasesSection() {
  const card=document.createElement('div');card.className='purchases-block';
  card.innerHTML='<h3>Закупки за период</h3><p class="muted">Что вы купили у себя: Stars и GRAM за выбранные даты, с ценой в USDT. Берутся только закупки, по которым вы ответили боту после одобрения заявки.</p><div class="purchase-limit-grid"><label>С даты<input id="purchases-from" type="date"></label><label>По дату<input id="purchases-to" type="date"></label></div><div class="sales-periods" role="group" aria-label="Быстрый период"><button type="button" data-purchase-days="7">7 дней</button><button type="button" data-purchase-days="30">30 дней</button><button type="button" data-purchase-days="0">Всё время</button></div><button id="purchases-show" class="secondary" type="button">Показать</button><p id="purchases-status" class="muted" role="status"></p><div id="purchases-content"></div>';
  $('sales-stats-content').parentElement.append(card);
  const today=new Date(),iso=date=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
  const setRange=days=>{$('purchases-to').value=iso(today);$('purchases-from').value=days?iso(new Date(today.getTime()-(days-1)*86400000)):'2024-01-01';};
  setRange(7);
  const shortDate=key=>{const [y,m,d]=key.split('-');return `${d}.${m}.${y.slice(2)}`;};
  const number=value=>String(Number(Number(value).toFixed(6)));
  const unit=asset=>asset==='STARS'?'звёзд':asset;
  const line=text=>{const p=document.createElement('p');p.className='purchase-line';p.textContent=text;return p;};
  const heading=text=>{const h=document.createElement('h3');h.textContent=text;return h;};
  async function load() {
    const button=$('purchases-show'),from=$('purchases-from').value,to=$('purchases-to').value,host=$('purchases-content');
    if (!from||!to) {$('purchases-status').textContent='Выберите обе даты.';return;}
    button.disabled=true;$('purchases-status').textContent='Считаем…';
    try {
      const data=await api(`/admin/purchases?from=${from}&to=${to}`);
      data.totals.sort((a,b)=>(a.asset==='STARS'?0:1)-(b.asset==='STARS'?0:1)||a.asset.localeCompare(b.asset));
      host.replaceChildren();
      if (!data.items.length) host.append(line('За этот период нет закупок с вашим ответом боту.'));
      else host.append(...data.totals.map(t=>line(`Куплено ${number(t.quantity)} ${unit(t.asset)}`)),heading('Когда и по какой цене'),...data.items.map(i=>line(`${number(i.quantity)} ${unit(i.asset)} по цене ${number(i.usdt)} USDT ( ${shortDate(i.date)} )`)),heading('Потрачено всего'),...data.totals.map(t=>line(`${number(t.quantity)} ${unit(t.asset)} — ${number(t.usdt)} USDT`)));
      if (data.without_cost) host.append(line(`Без ответа о закупке: ${data.without_cost}. Они не вошли в расчёт: бот спрашивает сумму сразу после одобрения заявки.`));
      $('purchases-status').textContent=`${shortDate(data.from)} — ${shortDate(data.to)}`;
    } catch(error) {$('purchases-status').textContent=error.message;notice(error.message,true);} finally {button.disabled=false;}
  }
  $('purchases-show').addEventListener('click',load);
  card.querySelectorAll('[data-purchase-days]').forEach(item=>item.addEventListener('click',()=>{setRange(Number(item.dataset.purchaseDays));load();}));
}
function setupRexGrantSection() {
  const card=document.createElement('div');card.className='glass';
  card.innerHTML='<h2>Выдать REX</h2><p class="muted">Начисляет или списывает REX прямо в базе. Правка Google-таблицы баланс не меняет: таблица только копия для отчётов. Чтобы списать, впишите минус. Пользователь должен хотя бы раз открыть приложение.</p><div class="purchase-limit-grid"><label>Telegram ID или @username<input id="rex-grant-user" type="text" inputmode="text" autocomplete="off" placeholder="123456789"></label><label>Сколько REX (минус — списать)<input id="rex-grant-amount" type="text" inputmode="decimal" autocomplete="off" placeholder="50"></label></div><div class="purchase-limit-grid" style="grid-template-columns:1fr"><label>Комментарий (для журнала)<input id="rex-grant-note" type="text" autocomplete="off" maxlength="120" placeholder="Например: компенсация"></label></div><p id="rex-grant-status" class="purchase-limit-status" role="status"></p><button id="rex-grant-save" class="secondary" type="button">Применить</button>';
  $('admin-rate').closest('.glass').after(card);
  $('rex-grant-save').addEventListener('click',async event=>{
    const button=event.currentTarget,user=$('rex-grant-user').value.trim(),amount=$('rex-grant-amount').value.trim(),note=$('rex-grant-note').value.trim();
    if (!user||!amount) {$('rex-grant-status').textContent='Укажите пользователя и количество REX.';return;}
    if (!await confirmAction(`${user}: ${amount.startsWith('-')?'списать':'начислить'} ${amount.replace(/^[+-]/,'')} REX?`)) return;
    button.disabled=true;$('rex-grant-status').textContent='Применяем…';
    try {
      const result=await api('/admin/rex-adjust',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user,amount,note})});
      const who=result.username?`@${result.username}`:result.firstName||result.userId;
      $('rex-grant-status').textContent=`Готово: ${who} — было ${result.before} REX, стало ${result.after} REX.`;notice('Баланс REX обновлён.');
      $('rex-grant-amount').value='';
    } catch(error) {$('rex-grant-status').textContent=error.message;notice(error.message,true);} finally {button.disabled=false;}
  });
}
function setupBuyRateSection() {
  const card=document.createElement('div');card.className='glass';
  card.innerHTML='<h2>Курс закупки USDT</h2><p class="muted">По какому курсу вы покупаете доллары. Нужен только для статистики прибыли: клиентские цены не меняются. Курс действует для заявок, созданных после сохранения, старые заявки считаются по прежнему курсу.</p><label for="admin-buy-rate">Ваша закупка, ₴ за 1 $</label><div class="input-wrap"><input id="admin-buy-rate" type="text" inputmode="decimal" autocomplete="off" placeholder="42"></div><p id="admin-buy-rate-status" class="muted" role="status">Курс закупки не задан — прибыль не считается.</p><button id="save-buy-rate" class="secondary" type="button">Сохранить закупку</button>';
  $('admin-rate').closest('.glass').after(card);
  const input=$('admin-buy-rate');
  input.addEventListener('input',()=>{input.dataset.dirty='true';});
  $('save-buy-rate').addEventListener('click',async event=>{
    const button=event.currentTarget;button.disabled=true;
    try {
      const saved=await api('/admin/buy-rate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rate:input.value.trim().replace(',','.')})});
      delete input.dataset.dirty;input.value=String(saved.rate);
      $('admin-buy-rate-status').textContent=`Сохранено: ${saved.rate} ₴ за $ · действует для новых заявок.`;notice('Курс закупки сохранён.');
    } catch(error) {$('admin-buy-rate-status').textContent=error.message;notice(error.message,true);} finally {button.disabled=false;}
  });
}
function fillBuyRate(buyRate) {
  const input=$('admin-buy-rate');
  if (!buyRate) return;
  if (document.activeElement!==input && input.dataset.dirty!=='true') input.value=String(buyRate.rate);
  $('admin-buy-rate-status').textContent=`Сейчас: ${buyRate.rate} ₴ за $ · с ${new Date(buyRate.from).toLocaleString('ru-RU')}.`;
}
async function refreshSalesStats() {
  if(!state?.isAdmin||salesStatsLoading)return;
  salesStatsLoading=true;
  const status=$('sales-stats-status'),host=$('sales-stats-content');status.textContent='Считаем продажи…';
  try {
    const data=await api(`/admin/sales-stats?days=${salesStatsDays}`);
    host.replaceChildren();
    const metrics=document.createElement('div');metrics.className='sales-metrics';
    for(const [kind,label,value] of [['total','Продано на',`${fmt(data.total_uah)} UAH`],['orders','Покупок',data.completed_orders],['customers','Покупателей',data.customers],['newcustomers','Новых покупателей',data.new_customers??0],['cost','Закупка',data.profit_known_orders?`${fmt(data.cost_uah)} UAH`:'нет данных'],['profit','Прибыль ≈',data.profit_known_orders?`${fmt(data.profit_uah)} UAH`:'нет данных'],['average','Средний чек',`${fmt(data.average_uah)} UAH`]]) {
      const metric=document.createElement('div');metric.className=`sales-metric sales-metric--${kind}`;const name=document.createElement('span');name.textContent=label;const amount=document.createElement('strong');amount.textContent=value;metric.append(name,amount);metrics.append(metric);
    }
    host.append(metrics,...(data.profit_known_orders?[profitNote(data)]:[]),...(SHOW_SALES_CHARTS?[salesChart(data.series,{title:'Объём продаж',value:point=>point.uah}),salesChart(data.series,{title:'Прибыль ≈',value:point=>point.profit,note:'Красный — убыток.'}),salesChart(data.series,{title:'Покупатели',value:point=>point.buyers,inner:point=>point.new_buyers,unit:'чел.',note:'Белая часть — новые покупатели.'})]:[]));
    const title=document.createElement('h3');title.textContent='Что покупали чаще всего';host.append(title);
    if(!data.products.length){const empty=document.createElement('p');empty.textContent='За этот период завершённых продаж нет.';host.append(empty);}
    for(const product of data.products){
      const row=document.createElement('div');row.className=`sales-product sales-product--${product.asset==='STARS'?'stars':'crypto'}`;
      const name=document.createElement('strong');name.textContent=product.asset==='STARS'?'Telegram Stars':product.asset;
      const count=document.createElement('span');count.textContent=`${product.count} покупок · ${fmt(product.uah)} UAH`;
      row.append(name,count);host.append(row);
    }
    status.textContent=`Учтены выполненные покупки без тестовых заявок · ${salesStatsDays===1?'последние 24 часа':salesStatsDays?`последние ${salesStatsDays} дней`:'всё время'}.`;
  }catch(error){host.replaceChildren();status.textContent=`Не удалось загрузить статистику: ${error.message}`;}
  finally{salesStatsLoading=false;}
}
function setupAssetPriceControls() {
  const card=document.createElement('div');
  card.className='glass';
  card.innerHTML=`<h2>Резервные цены криптовалют</h2><p class="muted">Основная цена берётся с бирж Bybit, Gate или MEXC каждые 3 минуты. Если биржи недоступны, приложение использует эти цены в USD за 1 монету. Проверяйте их актуальность.</p>${manualPriceAssets.map(asset=>`<div class="admin-asset-price-row"><label for="admin-asset-price-${asset}">${asset} · USD за 1</label><div class="input-wrap"><input id="admin-asset-price-${asset}" type="text" inputmode="decimal" autocomplete="off" placeholder="Резервная цена в USD"></div><button class="secondary" data-save-asset-price="${asset}" type="button">Сохранить ${asset}</button></div>`).join('')}`;
  $('admin-rate').closest('.glass').after(card);
  for (const asset of manualPriceAssets) {
    const input=$(`admin-asset-price-${asset}`);
    input.addEventListener('input',()=>{input.dataset.dirty='true';});
    card.querySelector(`[data-save-asset-price="${asset}"]`).addEventListener('click',async event=>{
      const button=event.currentTarget;
      button.disabled=true;
      try {
        const data=await api('/admin/asset-price',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset,usdPrice:input.value.trim()})});
        input.value=String(data.usdPrice);
        delete input.dataset.dirty;
        if (!['Bybit','Gate','MEXC'].includes(state.rates.prices[asset]?.source)) state.rates.prices[asset]={usd_price:data.usdPrice,source:'admin',stale:false};
        updateQuote();
        notice(`Резервная цена ${asset} сохранена.`);
      } catch(error) {notice(error.message,true);} finally {button.disabled=false;}
    });
  }
}
function setupPurchaseLimitsSection() {
  const card=document.createElement('div');card.className='glass';
  card.innerHTML=`<h2>Смена лимитов</h2><p class="muted">Укажите минимум и максимум в монетах (для Stars — целые числа, от 50 до 10 000 000). Новые лимиты применяются сразу после сохранения.</p><div class="purchase-limit-cards">${['USDT','GRAM','STARS'].map(name=>`<div class="purchase-limit-card purchase-limit-card--${name.toLowerCase()}"><div class="purchase-limit-heading"><strong>${name}</strong><span>Покупка ${name}</span></div><div class="purchase-limit-grid"><label>Минимум · ${name}<input id="limit-${name}-minCoin" type="text" inputmode="decimal" autocomplete="off"></label><label>Максимум · ${name}<input id="limit-${name}-maxCoin" type="text" inputmode="decimal" autocomplete="off"></label></div><p id="limit-${name}-status" class="purchase-limit-status" role="status">Текущие лимиты</p><button data-save-limit="${name}" class="secondary" type="button">Сохранить ${name}</button></div>`).join('')}</div>`;
  $('admin-rate').closest('.glass').after(card);
  for(const name of ['USDT','GRAM','STARS']) {
    const fields=['minCoin','maxCoin'].map(key=>$(`limit-${name}-${key}`));
    fields.forEach(input=>input.addEventListener('input',()=>{$(`limit-${name}-status`).textContent='Изменения не сохранены';input.dataset.dirty='true';}));
    const button=card.querySelector(`[data-save-limit="${name}"]`);
    button.addEventListener('click',async()=>{
      const [minCoin,maxCoin]=fields.map(input=>input.value.trim().replace(',','.'));
      button.disabled=true;$(`limit-${name}-status`).textContent='Сохраняем…';
      try {
        const saved=await api('/admin/purchase-limits',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset:name,minCoin,maxCoin})});
        state.rates.limits ||= {};state.rates.limits[name]={minCoin:saved.minCoin,maxCoin:saved.maxCoin};
        fields.forEach((input,index)=>{input.value=coinInputValue([saved.minCoin,saved.maxCoin][index]);delete input.dataset.dirty;});
        $(`limit-${name}-status`).textContent='Сохранено · действует для новых заявок';
        updateQuote();notice(`Лимиты ${name} сохранены.`);
      } catch(error) {$(`limit-${name}-status`).textContent=error.message;notice(error.message,true);} finally {button.disabled=false;}
    });
  }
}
const promoAssets=[['STARS','Stars','за 1 Star'],['GRAM','GRAM','за 1 GRAM']];
function promoStatusText(promo) {
  if (!promo || !(promo.until>Date.now())) return 'Акция выключена — цена по курсу доллара.';
  const left=Math.max(1,Math.ceil((promo.until-Date.now())/60000));
  return `Акция включена: ${promo.priceUah} ₴ · осталось ${left} мин. Курс доллара не используется.`;
}
function setupPromoSection() {
  const card=document.createElement('div');card.className='glass';
  card.innerHTML=`<h2>Акция: цена в гривнах</h2><p class="muted">На время акции актив продаётся по вашей цене в ₴, без привязки к курсу доллара. Курс UAH/USDT не меняется. По истечении времени акция выключится сама. Комиссия и кешбэк работают как обычно.</p><div class="purchase-limit-cards">${promoAssets.map(([name,label,unit])=>`<div class="purchase-limit-card"><div class="purchase-limit-heading"><strong>${label}</strong><span>Акция ${label}</span></div><div class="purchase-limit-grid"><label>Цена ${unit}, ₴<input id="promo-${name}-price" type="text" inputmode="decimal" autocomplete="off" placeholder="0.62"></label><label>Минут<input id="promo-${name}-minutes" type="number" min="1" max="1440" step="1" value="60"></label></div><p id="promo-${name}-status" class="purchase-limit-status" role="status">Акция выключена — цена по курсу доллара.</p><button data-promo-on="${name}" class="secondary" type="button">Включить акцию ${label}</button> <button data-promo-off="${name}" class="secondary" type="button">Выключить</button></div>`).join('')}</div>`;
  $('admin-rate').closest('.glass').after(card);
  async function send(name,body,button) {
    button.disabled=true;
    try {
      let result=await api('/admin/promo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset:name,...body})});
      if (result.needsConfirm) {
        if (!await confirmAction(result.message)) {$(`promo-${name}-status`).textContent='Не включено.';return;}
        result=await api('/admin/promo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset:name,...body,confirm:true})});
      }
      $(`promo-${name}-status`).textContent=result.enabled?promoStatusText(result):promoStatusText(null);
      state.rates.promo ||= {};
      if (result.enabled) state.rates.promo[name]={priceUah:result.priceUah,until:result.until};else delete state.rates.promo[name];
      notice(result.enabled?`Акция ${name} включена.`:`Акция ${name} выключена.`);
    } catch(error) {$(`promo-${name}-status`).textContent=error.message;notice(error.message,true);} finally {button.disabled=false;}
  }
  for (const [name] of promoAssets) {
    card.querySelector(`[data-promo-on="${name}"]`).addEventListener('click',event=>send(name,{enabled:true,priceUah:$(`promo-${name}-price`).value.trim().replace(',','.'),minutes:Number($(`promo-${name}-minutes`).value)},event.currentTarget));
    card.querySelector(`[data-promo-off="${name}"]`).addEventListener('click',event=>send(name,{enabled:false},event.currentTarget));
  }
}
function fillPromo(promo) {
  for (const [name] of promoAssets) $(`promo-${name}-status`).textContent=promoStatusText(promo?.[name]);
}
function fillPurchaseLimits(limits) {
  for(const name of ['USDT','GRAM','STARS']) {
    const range=limits?.[name] || purchaseRange(name);
    for(const key of ['minCoin','maxCoin']) {
      const input=$(`limit-${name}-${key}`);
      if(document.activeElement!==input && input.dataset.dirty!=='true') input.value=coinInputValue(range[key]);
    }
  }
}
function setupPagesAdmin() {
  if (!pagesMode) return;
  for (const section of document.querySelectorAll('#admin-tab .admin-section')) {
    const title=section.querySelector('h2')?.textContent;
    section.classList.toggle('hidden', !['Статистика продаж','Карта для оплаты','Курс UAH/USDT','Курс закупки USDT','Акция: цена в гривнах','Выдать REX','Смена лимитов','Кешбэк','Отправка подарков','Цены кейсов в REX','Призы кейсов','Минимум вывода бонусов','Вывод бонусов'].includes(title));
  }
  $('admin-tab').querySelector('.page-title .muted').textContent='Управляйте курсом, кешбэком и кейсами. Решения по заказам принимайте в боте.';
  $('admin-panel').querySelector('span').textContent='Панель администратора ↗';
}
function updateNetwork() {
  const usdt = asset === 'USDT';
  $('network-field').classList.toggle('hidden', !usdt);
  const network = usdt ? $('network').value : fixedNetworks[asset];
  $('recipient').placeholder = !network ? 'Сначала выберите сеть' : network === 'TRC20' ? 'T… (адрес Tron)' : network === 'BEP20' ? '0x… (адрес BNB Smart Chain)' : network === 'TON' ? 'UQ… или EQ… (адрес TON)' : network === 'SOL' ? 'Адрес Solana' : 'Адрес Dash';
  $('network-hint').textContent = network === 'TON' ? 'Введите адрес TON-кошелька, который поддерживает USDT в сети TON. Не вводите адрес контракта токена.' : network === 'TRC20' ? 'Введите адрес Tron (начинается с T). Выбирайте TRC20 и в кошельке получателя.' : network === 'BEP20' ? 'Введите адрес BNB Smart Chain (0x…). Выбирайте BEP20 и в кошельке получателя.' : 'Сеть должна совпадать с сетью кошелька получателя. Иначе перевод может быть потерян.';
  $('recipient').disabled = !network;
  $('recipient-network-label').textContent=network || '';
}
function showFlow(name) {
  if (document.activeElement?.matches?.('input,textarea')) document.activeElement.blur();
  const visible = ['payment','review'].includes(name) ? (name === 'payment' ? 'payment' : `${name}-view`) : `${name}-view`;
  for (const id of ['home-view', 'crypto-view', 'stars-view', 'payment', 'review-view']) $(id).classList.toggle('hidden', id !== visible);
  if (!['payment','review'].includes(name)) flow = name;
  showTab('exchange');
  document.body.classList.toggle('stars-mode', name === 'stars' || (['payment','review'].includes(name) && flow === 'stars'));
  window.scrollTo(0, 0);
}
function showPayment(order) {
  resetReceipt();
  activeOrder = order;
  flow = order.asset === 'STARS' ? 'stars' : 'crypto';
  $('pay-id').textContent = `#${order.public_code || order.id}`;
  $('pay-amount').textContent = `${fmt(order.uah_amount)} UAH`;
  $('pay-crypto').textContent = `${order.asset === 'STARS' ? Number(order.crypto_amount).toLocaleString('ru-RU') : fmtCrypto(order.crypto_amount)} ${order.asset}`;
  $('pay-card').textContent = order.card_number || state.card;
  showFlow('payment');
}
const draftCancellations=window.createDraftCancellationQueue({
  storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},
  send:code=>api(`/orders/${code}/cancel`,{method:'POST'}),
  onFailure:(code,error)=>{ notice(`Не удалось отменить заявку № ${code}: ${error.message}`,true); refresh().catch(()=>{}); }
});
function maybeShowResumeOrder() {
  const dialog=$('resume-order');
  if(dialog.open) return true;
  if(resumePromptDone || resumeCandidates===null || document.hidden || $('app-splash') || $('tab-tour').open || $('news-promo').open || rewardActive || !$('box-player').classList.contains('hidden') || !$('status-view').classList.contains('hidden')) return false;
  resumePromptDone=true;
  if(activeOrder) return false;
  resumeOrder=resumeCandidates.find(candidate=>state.orders?.some(order=>String(order.id)===String(candidate.id) && order.status==='pending_payment'));
  if(!resumeOrder) return false;
  $('resume-order-code').textContent=resumeOrder.public_code || resumeOrder.id;
  $('resume-order-asset').textContent=resumeOrder.asset==='STARS' ? Number(resumeOrder.crypto_amount).toLocaleString('ru-RU')+' Stars' : fmtCrypto(resumeOrder.crypto_amount)+' '+resumeOrder.asset;
  $('resume-order-amount').textContent=`${fmt(resumeOrder.uah_amount)} UAH`;
  dialog.showModal();
  showOverlay(dialog);
  $('resume-continue').focus({preventScroll:true});
  return true;
}
function closeResumeOrder(after) {
  hideOverlay($('resume-order'),()=>{ $('resume-order').close(); resumeOrder=null; after?.(); });
}
$('resume-order').addEventListener('cancel',event=>event.preventDefault());
$('resume-continue').addEventListener('click',()=>{
  const order=resumeOrder;
  if(!order) return;
  closeResumeOrder(()=>showPayment(order));
});
$('resume-cancel').addEventListener('click',()=>{
  if(!resumeOrder) return;
  const code=resumeOrder.id;
  const userId=state.user.tg_id;
  $('resume-continue').disabled=true; $('resume-cancel').disabled=true;
  draftCancellations.add(userId,code);
  state.orders=(state.orders || []).filter(order=>String(order.id)!==String(code));
  renderHistory(state.orders);
  closeResumeOrder(()=>{ $('resume-continue').disabled=false; $('resume-cancel').disabled=false; showNextReward(); });
  draftCancellations.flush(userId);
});
function renderOrderStatus(order, warning = '') {
  const done = order.status === 'completed';
  const rejected = order.status === 'rejected';
  const layer = $('status-view');
  layer.dataset.status = order.status;
  layer.dataset.orderId = String(order.id);
  $('status-code').textContent = '№ ' + (order.public_code || order.id);
  $('success-title').textContent = done ? 'Заявка выполнена' : rejected ? 'Заявка отклонена' : 'На проверке';
  $('status-description').textContent = rejected ? order.rejection_reason || 'Уточните причину в поддержке.' : done ? 'Выдача подтверждена' : warning ? 'Чек получен. Уведомление администратору задерживается.' : 'Чек получен';
  $('status-items').textContent = [fmtCrypto(order.crypto_amount) + ' ' + (order.asset === 'STARS' ? 'Stars' : order.asset), order.recipient].filter(Boolean).join(' · ');
  $('status-support').classList.toggle('hidden', !rejected && !warning);
  $('success-icon-path').setAttribute('d', done ? 'm18 32 10 10 18-20' : rejected ? 'm22 22 20 20m0-20L22 42' : 'M32 15v17l12 7');
}
function showSuccess(order, warning = '') {
  renderOrderStatus(order, warning);
  showFlow('home');
  showOverlay($('status-view'));
  $('status-home').focus();
}
function fillRewardCoins() {
  const host=$('reward-coins'); host.replaceChildren();
  for (let i=0;i<30;i++) {
    const coin=document.createElement('span'); coin.className='reward-coin'; coin.textContent='R';
    coin.style.setProperty('--coin-x',`${(i*37+11)%100}%`);
    coin.style.setProperty('--coin-delay',`${(i%10)*0.11}s`);
    coin.style.setProperty('--coin-duration',`${1.45+(i%5)*0.14}s`);
    coin.style.setProperty('--coin-size',`${18+(i%4)*7}px`);
    host.append(coin);
  }
}
function showNextReward() {
  if(maybeShowResumeOrder()) return;
  if (rewardActive || !rewardQueue.length || document.hidden || $('app-splash') || $('tab-tour').open || $('news-promo').open || !$('status-view').classList.contains('hidden') || !$('box-player').classList.contains('hidden')) return;
  rewardActive=rewardQueue.shift();
  $('reward-amount').textContent=`+${fmtTinerex(rewardActive.cashback_florcoin_tenths/10)} REX`;
  fillRewardCoins(); showOverlay($('reward-modal')); $('reward-close').focus();
}
function queueRewards(rows) {
  for (const item of rows || []) if (item.cashback_florcoin_tenths>0 && rewardActive?.id!==item.id && !rewardQueue.some(queued=>queued.id===item.id)) rewardQueue.push(item);
  showNextReward();
}
async function finishReward(openBox=false) {
  if (!rewardActive) return;
  $('reward-close').disabled=true; $('reward-box').disabled=true;
  try {
    await api(`/orders/${rewardActive.id}/reward-seen`,{method:'POST'});
    hideOverlay($('reward-modal'),()=>{ rewardActive=null; showNextReward(); });
    if (openBox) showTab(state?.boxEnabled ? 'box' : 'account');
  } catch(error) { notice(error.message,true); }
  finally { $('reward-close').disabled=false; $('reward-box').disabled=false; }
}
function renderHistory(orders) {
  const layer = $('status-view');
  const current = !layer.classList.contains('hidden') && orders.find(order => String(order.id) === layer.dataset.orderId);
  if (current && current.status !== layer.dataset.status) renderOrderStatus(current);
  const host = $('history'); host.replaceChildren();
  if (!orders.length) {
    const empty=document.createElement('div'); empty.className='orders-empty';
    const icon=document.createElement('span'); icon.className='orders-empty-art'; icon.setAttribute('aria-hidden','true');
    icon.innerHTML='<svg viewBox="0 0 80 96" fill="none"><path d="M18 6h48v78l-8-5-8 5-8-5-8 5-8-5-8 5V6Z" fill="currentColor"/><path d="M30 27h23M30 41h23M30 55h15" stroke="#654589" stroke-width="6" stroke-linecap="round"/></svg>';
    const title=document.createElement('h3');title.textContent='Заявок пока нет';
    const copy=document.createElement('p');copy.textContent='Здесь появятся ваши покупки и их статусы.';
    const action=document.createElement('button');action.type='button';action.className='primary';action.textContent='К покупкам';
    action.addEventListener('click',()=>{closeAccountSheet();showTab('exchange');showFlow('home');});
    empty.append(icon,title,copy,action);host.append(empty);return;
  }
  for (const order of orders) {
    const row = document.createElement('div'); row.className = 'history-item';
    const top = document.createElement('div'); top.className = 'history-top';
    const title = document.createElement('strong'); title.textContent = `#${order.public_code || order.id} · ${order.asset}${order.network ? ' · ' + order.network : ''}`;
    const status = document.createElement('span'); status.className = `status ${order.status}`; status.textContent = labels[order.status] || order.status;
    top.append(title, status);
    const bottom = document.createElement('div'); bottom.className = 'history-bottom';
    const detail = document.createElement('span'); detail.textContent = `${fmt(order.uah_amount)} UAH → ${order.asset === 'STARS' ? Number(order.crypto_amount) : fmtCrypto(order.crypto_amount)} ${order.asset}${order.status === 'rejected' && order.rejection_reason ? ` · Причина: ${order.rejection_reason}` : ''}`;
    const date = document.createElement('span'); date.textContent = order.created_at?.slice(0, 10) || '';
    bottom.append(detail, date); row.append(top, bottom);
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    const open = () => order.status === 'pending_payment' ? showPayment(order) : showSuccess(order);
    row.onclick = open;
    row.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } };
    host.append(row);
  }
}
function renderReferrals(referrals, invited) {
  const host=$('referral-list'); host.replaceChildren();
  $('referral-list-count').textContent=String(invited || 0);
  if (!referrals?.length) {
    const empty=document.createElement('p'); empty.className='referral-empty';
    empty.textContent=invited ? 'Список приглашённых появится после обновления данных.' : 'Пока никого нет. Поделитесь ссылкой с друзьями.';
    host.append(empty); return;
  }
  for (const person of referrals) {
    const row=document.createElement('div'); row.className='referral-person';
    const avatar=document.createElement('span'); avatar.className='referral-avatar';
    avatar.textContent=Array.from((person.first_name || person.username || '?').replace(/^@/, '') || '?')[0].toUpperCase();
    const publicPhoto=/^[A-Za-z0-9_]{5,32}$/.test(person.username || '') ? `https://t.me/i/userpic/320/${person.username}.jpg` : '';
    const photoSources=[person.avatar_url,person.photo_url,publicPhoto].flatMap(source=>{
      try { const url=new URL(source); return url.protocol==='https:'?[url.href]:[]; } catch { return []; }
    });
    if (photoSources.length) {
      const image=document.createElement('img'); image.alt=''; image.loading='lazy'; image.decoding='async'; image.referrerPolicy='no-referrer';
      image.onload=()=>avatar.classList.add('has-photo');
      image.onerror=()=>{ const next=photoSources.indexOf(image.src)+1; if (next<photoSources.length) image.src=photoSources[next]; else image.remove(); };
      image.src=photoSources[0]; avatar.append(image);
    }
    const info=document.createElement('span'); info.className='referral-person-info';
    const name=document.createElement('strong'); name.textContent=person.username ? `@${person.username}` : person.first_name || `Пользователь ${person.tg_id}`;
    const sub=document.createElement('small'); sub.textContent=person.username && person.first_name ? person.first_name : person.joined_at ? `С нами с ${prizeDate(person.joined_at)?.slice(0,8) || ''}` : '';
    info.append(name,sub);
    const badge=document.createElement('span'); badge.className=`referral-badge ${(person.referral_tinerex_tenths || person.bonus_credited) ? 'earned' : ''}`;
    badge.textContent=person.counts_for_opening ? 'Учтён в прогрессе' : person.referral_tinerex_tenths ? `+${person.referral_tinerex_tenths/10} REX ранее` : person.bonus_credited ? '+1 открытие ранее' : 'Приглашён ранее';
    row.append(avatar,info,badge); host.append(row);
  }
}
async function refresh(path = '/bootstrap', options) {
  const nextState = await api(path, options);
  // Capture the latest state after the request: /rates may finish while /bootstrap is in flight.
  const previousCase = state?.case;
  const previousRates = state?.rates;
  if (path==='/session' && !previousRates?.sellUsdUah) {
    const cached=readCachedRates();
    if (cached) { nextState.rates=cached; nextState.ratesDeferred=false; cachedRatesPending=true; }
  }
  if (nextState.caseDeferred && previousCase) nextState.case = previousCase;
  if (previousRates?.sellUsdUah > 0) { nextState.rates = previousRates; nextState.ratesDeferred = false; }
  state = nextState;
  if(state.maintenance&&!state.isAdmin)return;
  state.orders=(state.orders || []).filter(order=>order.status!=='pending_payment' || !draftCancellations.has(state.user.tg_id,order.id));
  if(path==='/bootstrap') draftCancellations.flush(state.user.tg_id);
  if(path==='/bootstrap' && resumeCandidates===null) resumeCandidates=(state.orders || []).filter(order=>order.status==='pending_payment');
  renderAvailability(state.availability);
  $('minimum').textContent=purchaseRangeText();
  $('profile-name').textContent = state.user.first_name || (state.user.username ? '@' + state.user.username : 'Пользователь');
  $('profile-id').textContent = state.user.username ? '@' + state.user.username : `Telegram ID: ${state.user.tg_id}`;
  $('avatar-letter').textContent = (state.user.first_name || state.user.username || 'T').slice(0, 1).toUpperCase();
  const photoUrl = telegramPhotoUrl(state.user.tg_id);
  if (photoUrl && photoUrl !== profilePhoto.dataset.failedSrc) {
    if (profilePhoto.getAttribute('src') !== photoUrl) { profileAvatar.classList.remove('has-photo'); profilePhoto.src = photoUrl; }
  } else { profileAvatar.classList.remove('has-photo'); profilePhoto.removeAttribute('src'); }
  $('invited').textContent = state.invited;
  renderReferrals(state.referrals,state.invited);
  const referralProgress=state.referralProgress;
  $('balance').textContent=referralProgress?.earned_opens ?? 0;
  $('referral-progress-label').textContent=referralProgress ? `${referralProgress.progress} из 3` : 'Обновляем…';
  $('referral-progress').value=referralProgress?.progress || 0;
  $('profile-balance-value').textContent = fmtTinerex((state.user.florcoin_balance_tenths || 0)/10);
  $('ref-link').textContent = state.botUsername ? `https://t.me/${state.botUsername}?start=ref_${state.user.tg_id}` : 'BOT_USERNAME не настроен';
  $('copy-ref').disabled = !state.botUsername;
  $('share-ref').disabled = !state.botUsername;
  $('admin-panel').classList.toggle('hidden', !state.isAdmin);
  $('daily-banner').hidden = !state.boxEnabled;
  $('tab-box').disabled = !state.boxEnabled;
  $('tab-box').setAttribute('aria-disabled', String(!state.boxEnabled));
  $('tab-box').setAttribute('aria-label', state.boxEnabled ? 'Удача' : 'Удача — скоро');
  $('tab-box').querySelector('.box-nav-soon').classList.toggle('hidden',state.boxEnabled);
  $('reward-box').firstChild.textContent = state.boxEnabled ? 'К удаче ' : 'В кабинет ';
  renderCase(state.case);
  renderHistory(state.orders);
  queueRewards(state.rewardPending);
  updateQuote();
  updateNetwork();
  updateStarsQuote();
  if (path === '/bootstrap' && (!$('account-tab').classList.contains('hidden') || !$('box-tab').classList.contains('hidden'))) refreshCase().catch(() => {});
  if (Date.now() - ratesLastLoadedAt > 180000) refreshRates().catch(() => {});
}
let ratesRefreshPromise = null;
let ratesLastLoadedAt = 0;
let ratesLastAttemptAt = 0;
function refreshRates() {
  if (ratesRefreshPromise) return ratesRefreshPromise;
  ratesLastAttemptAt = Date.now();
  const load=async section=>{const data=await api(`/${section}/rates`);
    if (!state) return;
    const previous=state.rates || {};
    state.rates={...previous,...data,prices:section==='crypto'?data.prices:previous.prices || data.prices};
    state.ratesDeferred = false;
    cachedRatesPending=false;
    ratesLastLoadedAt = Date.now();
    try { localStorage.setItem('tinerex-rates-cache',JSON.stringify({savedAt:ratesLastLoadedAt,rates:state.rates})); } catch {}
    updateQuote();
    updateStarsQuote();
  };
  // Each section becomes usable as soon as its own rate arrives.
  ratesRefreshPromise = Promise.allSettled(pagesMode?['crypto','stars'].map(load):[api('/rates').then(data=>{if(state){state.rates=data;state.ratesDeferred=false;updateQuote();updateStarsQuote();}})]).then(results=>{
    if(results.every(item=>item.status==='rejected')) throw results[0].reason;
  }).catch(error => {
    if (state) { state.ratesDeferred = false; updateQuote(); updateStarsQuote(); }
    if (!document.body.classList.contains('app-loading')) notice('Не удалось загрузить курсы. Попробуйте обновить страницу.',true);
    throw error;
  }).finally(() => { ratesRefreshPromise = null; });
  return ratesRefreshPromise;
}
function renderAvailability(status) {
  const online = Boolean(status?.online && status.until > Date.now());
  $('admin-availability-state').textContent = online ? `Онлайн до ${new Date(status.until).toLocaleString('ru-RU', {hour:'2-digit',minute:'2-digit',timeZone:'Europe/Kyiv'})} (Киев)` : 'Офлайн';
  $('admin-availability-state').classList.toggle('is-offline', !online);
  $('admin-availability-toggle').textContent = online ? 'Перейти в офлайн' : 'Включить онлайн на 8 часов';
}
async function copy(text) { try { await navigator.clipboard.writeText(text); notice('Скопировано'); } catch { notice('Не удалось скопировать', true); } }
function renderPrizeBalances(data) {
  const host = $('prize-balances'); host.replaceChildren();
  for (const asset of prizeAssets) {
    const balance = Number(data.prize_balances?.[asset] || 0);
    if(asset!=='GRAM' && balance<=0) continue;
    const minimum = Number(data.case_minimums?.[asset] || 0);
    const card = document.createElement('div'); card.className = `prize-balance prize-${asset.toLowerCase()}`;
    const top = document.createElement('div'); top.className = 'prize-balance-top';
    const name = document.createElement('strong'); name.textContent = asset;
    const amount = document.createElement('b'); amount.textContent = prizeAmount(balance);
    const icon=document.createElement('img');icon.className='prize-asset-icon';icon.src=prizeIcons[asset] || './assets/coins/'+asset.toLowerCase()+'.png';icon.alt='';icon.width=36;icon.height=36;
    top.append(icon,name,amount);
    const meter = document.createElement('div'); meter.className = 'prize-meter';
    const fill = document.createElement('i'); fill.style.width = `${minimum ? Math.min(100,balance/minimum*100) : 0}%`; meter.append(fill);
    const foot = document.createElement('div'); foot.className = 'prize-balance-foot';
    const threshold = document.createElement('span'); threshold.textContent = `Вывод от ${prizeAmount(minimum)} ${asset}`;
    const action = document.createElement('button'); action.type = 'button'; action.textContent = 'Вывести'; action.disabled = !minimum || balance < minimum;
    action.addEventListener('click',()=>{ selectedWithdrawalAsset=asset; $('case-withdraw-label').textContent=`TON-адрес для вывода ${prizeAmount(balance)} ${asset}`; $('case-withdraw-address').value=''; $('case-withdraw-form').classList.remove('hidden'); $('case-withdraw-address').scrollIntoView({block:'nearest',behavior:'smooth'}); $('case-withdraw-address').focus(); });
    foot.append(threshold,action); card.append(top,meter,foot); host.append(card);
  }
  const history = $('case-withdraw-history'); history.replaceChildren();
  for (const item of data.withdrawals || []) { const row=document.createElement('div'); row.className='case-withdraw-row'; row.textContent=`Вывод #${item.id} · ${prizeAmount(item.amount)} ${item.asset} · ${item.status === 'delivered' ? 'Отправлено' : item.status === 'rejected' ? 'Отклонено, возвращено' : 'На проверке'}`; history.append(row); }
}
let giftAdminLoading=false;
let giftRetryLoading=false;
let giftRetryBusy=false;
async function checkGiftRetries() {
  if(giftRetryLoading||giftRetryBusy||!state?.isAdmin)return;
  giftRetryLoading=true;
  const button=$('gift-retry-check'),host=$('gift-retry-list');button.disabled=true;
  button.textContent='Проверяем…';
  $('gift-retry-summary').textContent='Проверяем баланс бота и доступность подарков…';
  try {
    const data=await api('/admin/gifts/recheck');
    $('gift-retry-summary').textContent=data.error?`Проверка недоступна: ${data.error}`:`На балансе бота: ${data.balance} Stars. Проверка сама ничего не отправляет.`;
    host.replaceChildren();
    if(!data.items.length)host.textContent='Подарков, ожидающих отправки или повторного подтверждения, нет.';
    for(const item of data.items) {
      const card=document.createElement('div');card.className='admin-order gift-retry-card';
      const title=document.createElement('strong');
      const giftName=upcomingGifts.find(([id])=>id===item.gift_id)?.[1]||item.gift_id;
      title.textContent=`№${item.id} · ${giftName} · ${item.stars} Stars`;
      const recipient=document.createElement('p');recipient.textContent=`Получатель: ${item.user_id}`;
      const status=document.createElement('p');status.className='gift-retry-status';status.setAttribute('role','status');
      status.textContent=item.reason||(item.restored?'Вывод ранее отменён. Подарок находится в инвентаре.':'Готов к отправке');
      const hint=document.createElement('p');hint.className='gift-retry-hint';
      hint.textContent=item.can_retry?'Нажмите кнопку ниже и подтвердите отправку.':/недоступен в Telegram/.test(item.reason)?'Telegram сейчас не возвращает этот подарок в списке доступных. Повторное нажатие не поможет отправить его. Stars не списаны. Можно проверить доступность позже.':item.owner?'Сначала нужно освободить заявку. После этого доступность отправки проверится заново.':'Отправка остановлена. Причина указана выше. Проверка списка не списывает Stars.';
      card.append(title,recipient,status);
      card.append(hint);
      if(item.owner&&String(item.owner)===String(state.user.tg_id)){
        const release=document.createElement('button');release.type='button';release.className='secondary';release.textContent='Освободить и проверить';
        release.addEventListener('click',async()=>{release.disabled=true;try{await api(`/admin/operations/gift/${item.id}/release`,{method:'POST'});await checkGiftRetries();}catch(error){status.textContent=error.message;release.disabled=false;}});card.append(release);
      }
      const addRetry=()=>{
        const retry=document.createElement('button');retry.type='button';retry.className='secondary';retry.textContent='Повторить отправку';
        retry.addEventListener('click',async()=>{
          if(giftRetryBusy||giftRetryLoading)return;
          giftRetryBusy=true;button.disabled=true;
          const choice='original';
          const question=(item.restored?'Вернуть подарок из инвентаря в очередь? ':'')+`Отправить «${giftName}» пользователю ${item.user_id}? С баланса бота будет списано ${item.stars} Stars. Заявка №${item.id}.`;
          if(!await confirmAction(question)){giftRetryBusy=false;button.disabled=false;return;}
          for(const control of host.querySelectorAll('button'))control.disabled=true;
          retry.textContent='Запускаем отправку…';
          try {
            await api(`/admin/gifts/${item.id}/retry`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,choice,expectedGift:item.gift_id})});
            status.textContent='Запрос на отправку принят. Это ещё не подтверждение доставки.';
            hint.textContent='Нажмите «Обновить статус» ниже, чтобы проверить результат.';
            retry.textContent='Запрос принят';
          }catch(error){status.textContent=`Не удалось получить подтверждение: ${error.message}`;hint.textContent='Сначала обновите статус: запрос мог быть принят сервером.';retry.textContent='Нужна повторная проверка';}
          finally {giftRetryBusy=false;button.disabled=false;}
          const refresh=document.createElement('button');refresh.type='button';refresh.className='secondary';refresh.textContent='Обновить статус';refresh.addEventListener('click',()=>checkGiftRetries());card.append(refresh);
        });
        card.append(retry);
      };
      if(item.can_retry)addRetry();
      host.append(card);
    }
  } catch(error) {host.replaceChildren();$('gift-retry-summary').textContent=`Не удалось проверить подарки: ${error.message}. Нажмите «Обновить список», чтобы повторить проверку.`;}
  finally {button.disabled=false;button.textContent='Обновить список';giftRetryLoading=false;}
}
async function refreshGiftAdmin(force=false) {
  if(giftAdminLoading || !state?.isAdmin || (!force && $('admin-gift-orders').querySelector('[data-dirty=true]'))) return;
  giftAdminLoading=true;
  try {
    const data=await api('/admin/gift-accounting');
    $('gift-admin-summary').textContent='Кешбэк за покупки — в REX. Вывод подарков выполняется автоматически после подтверждения клиента.';
    const host=$('admin-gift-orders');host.replaceChildren();
    if(!data.orders.length && !data.claims?.length) host.textContent='Подарков на отправку нет.';
    for(const claim of data.claims || []) {
      const form=document.createElement('form');form.className='admin-order gift-accounting-form';
      const title=document.createElement('strong');title.textContent=`Подарок № ${claim.id} · ${claim.name}`;
      const info=document.createElement('p');info.textContent=`Клиент ID ${claim.user_id}`;
      const mine=String(claim.owner)===String(state.user.tg_id);
      const owner=document.createElement('p');owner.className='operation-owner';owner.textContent=mine?'Закреплено за вами':claim.owner?'В работе у администратора '+claim.owner:'Ожидает исполнителя';
      const take=document.createElement('button');take.type='button';take.className='secondary';take.textContent=mine?'Освободить заявку':'Взять в работу';take.disabled=Boolean(claim.owner && !mine);
      take.addEventListener('click',async()=>{take.disabled=true;try{await api(`/admin/operations/gift/${claim.id}/${mine?'release':'claim'}`,{method:'POST'});await refreshGiftAdmin(true);}catch(error){notice(error.message,true);take.disabled=false;}});
      const label=document.createElement('p');label.textContent='Повторная отправка — в списке ниже. Если заявка закреплена за вами, сначала освободите её и обновите список.';
      const reason=document.createElement('input');reason.type='text';reason.placeholder='Причина отмены';reason.setAttribute('aria-label','Причина отмены подарка');
      const cancel=document.createElement('button');cancel.type='button';cancel.className='text-button';cancel.textContent='Отменить отправку';
      for(const control of [reason,cancel]) control.disabled=!mine;
      form.addEventListener('input',()=>{form.dataset.dirty='true';});
      const finish=async action=>{
        if(action==='rejected' && reason.value.trim().length<3) return notice('Укажите причину отмены.',true);
        cancel.disabled=true;
        try {
          await api(`/admin/gifts/${claim.id}/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reason:reason.value})});
          form.remove();notice(action==='delivered'?'Подарок отмечен отправленным.':'Отправка отменена.');await refreshGiftAdmin();
        } catch(error) {notice(error.message,true);} finally {cancel.disabled=false;}
      };
      form.addEventListener('submit',event=>event.preventDefault());cancel.addEventListener('click',()=>finish('rejected'));
      form.append(title,info,owner,take,label,reason,cancel);host.append(form);
    }
  } finally {giftAdminLoading=false;}
}
function renderWinningRow(row,item) {
  const icon=document.createElement('img');icon.className='winning-icon';icon.alt='';icon.loading='lazy';
  icon.src=item.gift_id && upcomingGifts.some(([id])=>id===item.gift_id) ? './assets/gifts/'+item.gift_id+'.webp' : prizeIcons[item.prize_asset] || prizeIcons.GRAM;
  const content=document.createElement('div');content.className='winning-copy';
  const title=document.createElement('strong');title.textContent=item.gift_id?item.gift_name:prizeAmount(item.prize_amount)+' '+item.prize_asset;
  const detail=document.createElement('small');const box=item.box_id==='spark'&&['free','referral'].includes(item.payment_method)?'Сияние':boxNames[item.box_id]||'Сияние';
  detail.textContent=box+' · '+(prizeDate(item.created_at)||'#'+item.id);
  const statuses={gift_inventory:['В инвентаре','inventory'],gift_sold:['Продан за REX','sold'],gift_pending:['В очереди','queued'],gift_delivered:['Отправлен','sent'],gift_rejected:['Отменён','rejected'],credited:['На балансе','credited'],delivered:['Отправлено','sent']};
  const [label,tone]=statuses[item.status] || [item.payout_address?'Ожидает выдачи':'Укажите адрес','queued'];
  const badge=document.createElement('span');badge.className='section-status status-'+tone;badge.textContent=label;
  content.append(title,detail,badge);row.append(icon,content);
}
function renderCase(data) {
  if (Number.isFinite(data.server_now) && data.server_now !== caseServerTimestamp) {
    caseServerTimestamp = data.server_now;
    caseClockOffsetMs = data.server_now - Date.now();
  }
  const free = Date.now() + caseClockOffsetMs >= data.next_free_at;
  const cost = data.case_costs_tenths?.[selectedBoxId];
  const useFree = selectedBoxId === 'daily' && free;
  const useBonus = selectedBoxId === 'daily' && !free && data.bonus_opens > 0;
  $('profile-balance-value').textContent = fmtTinerex((data.florcoin_balance_tenths || 0)/10);
  $('luck-balance-value').textContent = fmtTinerex((data.florcoin_balance_tenths || 0)/10);
  for (const id of Object.keys(boxNames)) {
    $(`box-cost-${id}`).textContent = id === 'daily' ? (free ? 'Бесплатно сегодня' : data.bonus_opens > 0 ? 'Бонусное открытие' : 'Идёт обратный отсчёт') : data.case_costs_tenths?.[id] == null ? 'Уточняем цену…' : `${fmtTinerex(data.case_costs_tenths[id]/10)} REX`;
    const option = document.querySelector(`[data-box-id="${id}"]`);
    option.classList.toggle('selected', selectedBoxId === id);
    option.setAttribute('aria-pressed', String(selectedBoxId === id));
  }
  $('open-box').disabled = boxRequestPending || state?.caseDeferred || !casePrizePools?.[selectedBoxId] || (selectedBoxId === 'daily' ? !useFree && !useBonus : cost == null || (data.florcoin_balance_tenths || 0) < cost);
  $('open-box').textContent = 'Испытать удачу';
  $('box-next').textContent = selectedBoxId === 'daily' ? '' : cost == null ? 'Уточняем цену…' : `${fmtTinerex(cost/10)} REX`;
  $('case-prizes-countdown').classList.toggle('hidden', selectedBoxId !== 'daily');
  $('case-sheet-title').textContent = boxNames[selectedBoxId];
  $('case-sheet').dataset.case = selectedBoxId;
  updateDailyCountdown();
  renderPrizeBalances(data);
  renderInventory(data);
  const host = $('box-history'); host.replaceChildren();
  $('box-history-title').textContent = `История моих выигрышей (${data.history.length})`;
  if (!data.history.length) { host.textContent = 'Выигрышей пока нет'; return; }
  for (const item of data.history) { const row = document.createElement('div'); row.className = 'history-item'; renderWinningRow(row,item); if (!item.payout_address && item.status === 'pending') { row.classList.add('actionable'); row.tabIndex=0; row.setAttribute('role','button'); const openWallet=()=>{boxOpening=item; $('box-prize').textContent=`Вы получили ${prizeAmount(item.prize_amount)} ${item.prize_asset}`; $('box-recipient-note').textContent=`Адрес будет закреплён за выигрышем #${item.id}.`; $('box-reveal-prize').textContent=`${prizeAmount(item.prize_amount)} ${item.prize_asset}`; setBoxRevealPrize(item.prize_asset); $('box-credited').classList.add('hidden'); $('box-legacy-claim').classList.remove('hidden'); $('box-reveal').classList.remove('hidden'); $('box-frame').src='about:blank'; showOverlay($('box-result')); showOverlay($('box-player'));}; row.addEventListener('click',openWallet); row.addEventListener('keydown',event=>{if(event.key==='Enter')openWallet();}); } host.append(row); }
}
function updateDailyCountdown() {
  if (selectedBoxId !== 'daily' || !state?.case) return;
  const data = state.case;
  const label=$('case-countdown-label'), value=$('case-countdown-value');
  const seconds = Math.max(0, Math.ceil((data.next_free_at - Date.now() - caseClockOffsetMs) / 1000));
  if (!seconds) { label.textContent='Бесплатный кейс'; value.textContent='Можно открыть сейчас'; $('open-box').disabled=boxRequestPending || state.caseDeferred || !casePrizePools?.daily; $('box-next').textContent=''; return; }
  if (data.bonus_opens > 0) { label.textContent='Бонусное открытие доступно'; } else { label.textContent='До бесплатного открытия'; }
  const hours = String(Math.floor(seconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor(seconds % 3600 / 60)).padStart(2, '0');
  const remainder = String(seconds % 60).padStart(2, '0');
  value.textContent = `${hours}:${minutes}:${remainder}`;
}
setInterval(() => { if (!document.hidden && !$('case-sheet').classList.contains('hidden')) updateDailyCountdown(); }, 1000);
let caseRefreshPromise = null,caseMutationVersion=0;
function refreshCase() {
  if (caseRefreshPromise) return caseRefreshPromise;
  const version=caseMutationVersion;
  caseRefreshPromise = api('/cases/daily').then(data => { if (state && version===caseMutationVersion) { state.case = data; state.caseDeferred = false; renderCase(data); } }).finally(() => { caseRefreshPromise = null; });
  return caseRefreshPromise;
}
function renderCasePrizes() {
  const host=$('case-prizes-list'); host.replaceChildren(); host.classList.add('case-content-grid');
  const prizes=casePrizePools?.[selectedBoxId];
  if (!Array.isArray(prizes) || !prizes.length) { host.textContent='Не удалось загрузить состав призов. Откройте карточку ещё раз.'; return; }
  for (const prize of prizes) {
    const asset=String(prize.asset || '').toUpperCase();
    if (!prizeAssets.includes(asset)) continue;
    const row=document.createElement('div'); row.className='case-content-card case-content-active';
    const icon=document.createElement('img'); icon.src=prizeIcons[asset]; icon.alt=''; icon.width=90; icon.height=90;
    const name=document.createElement('strong'); name.textContent=asset;
    row.append(icon,name); host.append(row);
  }
  for(const [id,name] of upcomingGifts) {
    const card=document.createElement('div'); card.className='case-content-card';
    const image=document.createElement('img'); image.src=`./assets/gifts/${id}.webp`; image.alt=''; image.width=90; image.height=90; image.loading='lazy'; image.decoding='async';
    const label=document.createElement('strong'); label.textContent=name;
    card.append(image,label);host.append(card);
  }
}
function renderInventory(data) {
  const host=$('inventory-list');host.replaceChildren();
  const items=data?.inventory || [];
  $('inventory-count').textContent=String(items.length);
  if(state?.caseDeferred) {host.classList.add('is-empty');host.textContent='Загружаем инвентарь…';return;}
  host.classList.toggle('is-empty',!items.length);
  if(!items.length) {
    const icon=document.createElement('span');icon.className='inventory-empty-icon';icon.textContent='◇';
    const title=document.createElement('strong');title.textContent='Здесь будут ваши подарки';
    const copy=document.createElement('p');copy.textContent='Открывайте кейсы — выигранные подарки сохранятся в инвентаре.';
    host.append(icon,title,copy);return;
  }
  for(const item of items) {
    if(!upcomingGifts.some(([id])=>id===item.gift_id)) continue;
    const card=document.createElement('article');card.className='inventory-card';
    const art=document.createElement('div');art.className='inventory-art';
    const image=document.createElement('img');image.src=`./assets/gifts/${item.gift_id}.webp`;image.alt=item.gift_name;image.width=128;image.height=128;image.loading='lazy';image.decoding='async';art.append(image);
    const name=document.createElement('h3');name.textContent=item.gift_name;
    card.append(art,name);
    if(item.status==='gift_pending') {
      card.classList.add('is-pending');
      const status=document.createElement('div');status.className='inventory-pending';status.setAttribute('role','status');
      const badge=document.createElement('span');badge.className='section-status status-queued';badge.textContent='◷ В очереди';
      const title=document.createElement('strong');title.textContent='Ожидает отправки';
      const copy=document.createElement('p');copy.textContent='Заявка принята. Повторно запрашивать вывод не нужно.';
      status.append(badge,title,copy);card.append(status);
    } else if(item.status==='gift_inventory') {
      const badge=document.createElement('span');badge.className='section-status status-credited';badge.textContent='✓ В инвентаре';card.append(badge);
      const actions=document.createElement('div');actions.className='inventory-card-actions';
      for(const [action,label] of [['sell',`Продать за ${fmtTinerex(item.sell_tinerex_tenths/10)} REX`],['withdraw','Вывести']]) {
        const button=document.createElement('button');button.type='button';button.className=action==='sell'?'inventory-sell':'inventory-withdraw';button.textContent=label;
        button.addEventListener('click',()=>openInventoryAction(item,action));actions.append(button);
      }
      card.append(actions);
    }
    host.append(card);
  }
}
let inventoryChoice=null,inventoryBusy=false,inventoryReturnFocus=null;
function openInventoryAction(item,action) {
  if(inventoryBusy || item.status!=='gift_inventory') return;
  inventoryChoice={id:item.id,action};inventoryReturnFocus=document.activeElement;
  const sell=action==='sell';
  $('inventory-action-sheet').classList.toggle('is-withdraw',!sell);
  $('inventory-action-title').textContent=sell?'Продать подарок?':'Вывести подарок?';
  $('inventory-action-image').src=`./assets/gifts/${item.gift_id}.webp`;
  $('inventory-action-image').alt=item.gift_name;
  $('inventory-action-copy').textContent=sell?`Подарок «${item.gift_name}» будет обменян на REX. Отменить продажу нельзя.`:'Уверены ли вы, что хотите вывести подарок, а не продать его?';
  $('inventory-action-value').textContent=sell?`+${fmtTinerex(item.sell_tinerex_tenths/10)} REX`:state?.user.username?'@'+state.user.username:'Ваш Telegram ID: '+state?.user.tg_id;
  $('inventory-action-confirm').textContent=sell?'Подтвердить продажу':'Вывести';
  $('inventory-action-cancel').textContent=sell?'Оставить в инвентаре':'Оставить';
  $('inventory-action-error').hidden=true;
  showOverlay($('inventory-action-sheet'));$('inventory-action-cancel').focus();
}
function closeInventoryAction() {
  if(inventoryBusy) return;
  inventoryChoice=null;hideOverlay($('inventory-action-sheet'),()=>inventoryReturnFocus?.focus?.());
}
for(const id of ['inventory-action-cancel','inventory-action-close','inventory-action-backdrop']) $(id).addEventListener('click',closeInventoryAction);
$('inventory-action-confirm').addEventListener('click',async()=>{
  if(inventoryBusy || !inventoryChoice) return;
  const choice={...inventoryChoice};inventoryBusy=true;caseMutationVersion++;
  const buttons=['inventory-action-confirm','inventory-action-cancel','inventory-action-close','inventory-action-backdrop'].map($);
  buttons.forEach(button=>button.disabled=true);$('inventory-action-error').hidden=true;
  try {
    const result=await api(`/inventory/${choice.id}/${choice.action}`,{method:'POST'});
    state.case=result.status;renderCase(result.status);
    if(state.user)state.user.florcoin_balance_tenths=result.status.florcoin_balance_tenths;
    inventoryBusy=false;closeInventoryAction();
    notice(choice.action==='sell'?`+${fmtTinerex(result.opening.sell_tinerex_tenths/10)} REX на балансе`:'Отправляем подарок в Telegram. Повторно запрашивать вывод не нужно.');
  } catch(error) {
    $('inventory-action-error').textContent=error.message;$('inventory-action-error').hidden=false;
    const previous=caseRefreshPromise;
    Promise.resolve(previous).catch(()=>{}).then(()=>refreshCase()).catch(()=>{});
  } finally {inventoryBusy=false;buttons.forEach(button=>button.disabled=false);}
});
document.addEventListener('keydown',event=>{if(event.key==='Escape' && !$('inventory-action-sheet').classList.contains('hidden')){event.preventDefault();closeInventoryAction();}});
const preloadedGifts=new Map();
function preloadGiftImages() {
  for(const [id] of upcomingGifts) if(!preloadedGifts.has(id)) {const image=new Image();image.src=`./assets/gifts/${id}.webp`;preloadedGifts.set(id,image);}
}
let caseSheetReturnFocus=null;
function openCaseSheet() {
  caseSheetReturnFocus=document.activeElement;
  $('case-sheet').querySelector('.case-sheet-scroll').scrollTop=0;
  document.body.classList.add('sheet-open');
  showOverlay($('case-sheet'));
  $('case-sheet-close').focus();
  renderCasePrizes();
  preloadGiftImages();
  if(state?.case) renderCase(state.case);
  prepareBoxScene();
}
function closeCaseSheet() {
  if ($('case-sheet').classList.contains('hidden')) return;
  hideOverlay($('case-sheet'),()=>{
    document.body.classList.remove('sheet-open');caseSheetReturnFocus?.focus?.();
    if(!boxRequestPending && !boxOpening) {
      $('box-frame').src='about:blank'; $('box-frame').classList.add('hidden');
      $('box-player').classList.add('hidden'); $('box-player').classList.remove('is-preparing');
      boxSceneReady=false;
    }
  });
}
$('case-sheet-close').addEventListener('click',closeCaseSheet);
$('case-sheet-backdrop').addEventListener('click',closeCaseSheet);
function adminButton(label, action, className = '') { const button = document.createElement('button'); button.type = 'button'; button.className = `admin-action ${className}`; button.textContent = label; button.addEventListener('click', action); return button; }
const reputationLabels = { neutral:'Без оценки', trusted:'Надёжный', watch:'Проверять', blocked:'Не обслуживать' };
function adminCustomerProfile(order) {
  const customer = order.customer;
  const details = document.createElement('details'); details.className = 'customer-profile';
  if (!customer) return details;
  const summary = document.createElement('summary');
  const title = document.createElement('span'); title.textContent = `ID ${customer.tg_id} · ${customer.completed_orders} сделок`;
  const badge = document.createElement('b'); badge.className = `customer-reputation ${customer.reputation}`; badge.textContent = reputationLabels[customer.reputation] || reputationLabels.neutral;
  summary.append(title,badge);
  const body = document.createElement('div'); body.className = 'customer-profile-body';
  const stats = document.createElement('div'); stats.className = 'customer-stats';
  for (const [label,value] of [['Выполнено',customer.completed_orders],['Оборот',`${fmt(customer.completed_uah)} UAH`],['Отклонено',customer.rejected_orders],['Всего заявок',customer.total_orders]]) {
    const item=document.createElement('div'); const caption=document.createElement('span'); caption.textContent=label; const number=document.createElement('strong'); number.textContent=value; item.append(caption,number); stats.append(item);
  }
  const label = document.createElement('label'); label.textContent = 'Репутация';
  const select = document.createElement('select'); select.setAttribute('aria-label',`Репутация клиента ${customer.tg_id}`);
  for (const [value,text] of Object.entries(reputationLabels)) { const option=document.createElement('option'); option.value=value; option.textContent=text; select.append(option); }
  select.value = customer.reputation;
  const noteLabel = document.createElement('label'); noteLabel.textContent = 'Заметка для админа';
  const note = document.createElement('textarea'); note.maxLength=300; note.rows=2; note.placeholder='Например: спорный платёж'; note.value=customer.admin_note || ''; note.setAttribute('aria-label',`Заметка о клиенте ${customer.tg_id}`);
  const hint = document.createElement('small'); hint.textContent='«Не обслуживать» остановит создание новых заявок. Текущие заявки обработайте вручную.';
  const save = adminButton('Сохранить репутацию', async () => {
    save.disabled=true;
    try {
      await api(`/admin/users/${encodeURIComponent(customer.tg_id)}/reputation`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({reputation:select.value,note:note.value})});
      notice('Репутация клиента сохранена.');
      await refreshAdmin();
    } catch(error) { notice(error.message,true); save.disabled=false; }
  });
  body.append(stats,label,select,noteLabel,note,hint,save); details.append(summary,body);
  return details;
}
function renderAdminPromos(rows) {
  const host = $('admin-promos'); host.replaceChildren();
  for (const item of rows) {
    const card = document.createElement('div'); card.className = 'admin-order promo-admin';
    const heading = document.createElement('strong'); heading.textContent = `#${item.id} · ${item.active ? 'Показывается' : 'Скрыт'}`; card.append(heading);
    const fields = {};
    for (const [key, label, value] of [['title','Заголовок',item.title],['description','Описание',item.description],['cta','Кнопка',item.cta],['target','Переход',item.target],['position','Порядок',item.position]]) {
      const caption = document.createElement('label'); caption.textContent = label;
      const input = document.createElement('input'); input.value = value; input.type = key === 'position' ? 'number' : 'text';
      if (key === 'position') input.step = '1';
      const wrap = document.createElement('div'); wrap.className = 'input-wrap'; wrap.append(input); card.append(caption,wrap); fields[key] = input;
    }
    const imageLabel = document.createElement('label'); imageLabel.textContent = 'Изображение JPG, PNG или WebP · до 3 МБ';
    const imageInput = document.createElement('input'); imageInput.type = 'file'; imageInput.accept = 'image/png,image/jpeg,image/webp';
    card.append(imageLabel,imageInput);
    if (item.imageUrl && item.active) { const img = document.createElement('img'); img.className = 'promo-admin-image'; img.src = `${item.imageUrl}?v=${Date.now()}`; img.alt = ''; card.append(img); }
    imageInput.addEventListener('change', async () => {
      const file = imageInput.files[0]; if (!file) return;
      const body = new FormData(); body.append('image', file);
      try { await api(`/admin/promos/${item.id}/image`, { method:'POST', body }); notice('Изображение баннера сохранено.'); await refresh(); await refreshAdmin(); }
      catch(error) { notice(error.message,true); }
    });
    const actions = document.createElement('div'); actions.className = 'admin-actions';
    const save = async active => {
      try {
        await api(`/admin/promos/${item.id}`, { method:'PATCH', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ title:fields.title.value, description:fields.description.value, cta:fields.cta.value, target:fields.target.value, position:Number(fields.position.value), active }) });
        notice('Баннер сохранён.'); await refresh(); await refreshAdmin();
      } catch(error) { notice(error.message,true); }
    };
    actions.append(adminButton('Сохранить', () => save(item.active), 'success'), adminButton(item.active ? 'Скрыть' : 'Показать', () => save(!item.active)));
    card.append(actions); host.append(card);
  }
}
function renderAdminCasePrizes(pools) {
  const host = $('admin-case-prizes');
  if (!host.children.length) {
    for (const [id, name] of Object.entries(boxNames)) {
      const card = document.createElement('div'); card.className = 'admin-prize-box'; card.dataset.boxId = id;
      const heading = document.createElement('strong'); heading.textContent = name; card.append(heading);
      const columns = document.createElement('div'); columns.className = 'admin-prize-columns';
      for (const label of ['Монета','Количество','Шанс, %']) { const caption=document.createElement('span'); caption.textContent=label; columns.append(caption); }
      card.append(columns);
      for (let index = 0; index < 3; index++) {
        const row = document.createElement('div'); row.className = 'admin-prize-row';
        const asset = document.createElement('select'); asset.setAttribute('aria-label', `Актив приза ${index + 1} — ${name}`); asset.dataset.field = 'asset';
        for (const value of activePrizeAssets) { const option = document.createElement('option'); option.value = value; option.textContent = value; asset.append(option); }
        const amount = document.createElement('input'); amount.type = 'number'; amount.min = '0.0001'; amount.max = '0.001'; amount.step = '0.000001'; amount.inputMode = 'decimal'; amount.placeholder = 'Количество'; amount.setAttribute('aria-label', `Количество приза ${index + 1} — ${name}`); amount.dataset.field = 'amount';
        const weight = document.createElement('input'); weight.type = 'number'; weight.min = '1'; weight.max = '100'; weight.step = '1'; weight.inputMode = 'numeric'; weight.placeholder = 'Шанс %'; weight.setAttribute('aria-label', `Шанс приза ${index + 1} — ${name}`); weight.dataset.field = 'weight';
        row.append(asset,amount,weight); row.addEventListener('input',()=>{card.dataset.dirty='true';}); card.append(row);
      }
      const total = document.createElement('small'); total.className = 'admin-prize-total'; card.append(total);
      card.addEventListener('input',()=>{ const sum=[...card.querySelectorAll('[data-field="weight"]')].reduce((n,input)=>n+Number(input.value||0),0); total.textContent=`Сумма шансов: ${sum}% / 100%`; });
      const save = adminButton('Сохранить призы',async()=>{
        const prizes = [...card.querySelectorAll('.admin-prize-row')].map(row=>Object.fromEntries([...row.children].map(input=>[input.dataset.field,input.value])));
        save.disabled=true;
        try { const data=await api(`/admin/case-prizes/${id}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prizes})}); delete card.dataset.dirty; renderAdminCasePrizes(data.pools); notice(`Призы кейса «${name}» сохранены.`); }
        catch(error) { notice(error.message,true); }
        finally { save.disabled=false; }
      });
      card.append(save); host.append(card);
    }
  }
  for (const card of host.children) {
    if (card.dataset.dirty === 'true') continue;
    const prizes = pools?.[card.dataset.boxId] || [];
    [...card.querySelectorAll('.admin-prize-row')].forEach((row,index)=>{
      const prize = prizes[index]; if (!prize) return;
      row.querySelector('[data-field="asset"]').value = prize.asset;
      row.querySelector('[data-field="amount"]').value = prize.amount;
      row.querySelector('[data-field="weight"]').value = prize.weight;
    });
    card.querySelector('.admin-prize-total').textContent = `Сумма шансов: ${prizes.reduce((sum,item)=>sum+item.weight,0)}% / 100%`;
  }
}
async function refreshAdmin() {
  if (!state?.isAdmin) return;
  if (pagesMode) {
    if($('admin-gift-orders').closest('details')?.open) refreshGiftAdmin().catch(error=>notice(error.message,true));
    const [settings,box]=await Promise.all([api('/admin/settings'),api('/admin/box')]);
    renderMaintenanceAdmin(settings.maintenance===true);
    fillPurchaseLimits(settings.limits);
    fillPromo(settings.promo);
    fillBuyRate(settings.buyRate);
    for (const [id,value] of [['admin-card',settings.card],['admin-rate',settings.usdUahRate],['admin-cashback',settings.cashbackPercent],...manualPriceAssets.map(asset=>[`admin-asset-price-${asset}`,settings.assetPrices?.[asset] || '']),...paidBoxIds.map(id=>[`admin-cost-${id}`,(box.costs?.[id] || 0)/10]),...prizeAssets.map(asset=>[`admin-min-${asset}`,box.minimums?.[asset] || ''])]) {
      const input=$(id);
      if (document.activeElement!==input && input.dataset.dirty!=='true') input.value=value;
    }
    renderAdminCasePrizes(box.pools);
    $('admin-case-withdrawals-section').querySelector('summary').textContent=`Вывод бонусов (${box.withdrawals.length})`;
    const host=$('admin-case-withdrawals');host.replaceChildren();
    if (!box.withdrawals.length) host.textContent='Запросов на вывод нет.';
    for (const item of box.withdrawals) {
      const card=document.createElement('div');card.className='admin-order';
      const title=document.createElement('strong');title.textContent=`#${item.id} · ${prizeAmount(item.amount)} ${item.asset}`;
      const info=document.createElement('p');info.textContent=`Клиент ID ${item.user_id}`;
      const address=document.createElement('code');address.textContent=item.payout_address;
      const actions=document.createElement('div');actions.className='admin-actions';
      actions.append(adminButton('Отправил бонусы',()=>adminCaseWithdrawalAction(item,'delivered'),'success'),adminButton('Отклонить',()=>adminCaseWithdrawalAction(item,'rejected'),'danger'));
      card.append(title,info,address,actions);host.append(card);
    }
    return;
  }
  const data = await api('/admin/dashboard');
  renderAvailability(data.availability);
  for (const [id, value] of [
    ['admin-card', data.card],
    ['admin-rate', data.rates.usdUahRate],
    ['admin-cashback', data.rates.cashbackPercent],
    ...manualPriceAssets.map(asset => [`admin-asset-price-${asset}`,data.rates.prices?.[asset]?.usd_price || '']),
    ...paidBoxIds.map(id => [`admin-cost-${id}`, (data.caseCosts?.[id] || 0) / 10]),
    ...prizeAssets.map(asset => [`admin-min-${asset}`, data.caseMinimums?.[asset] || ''])
  ]) {
    const input = $(id);
    if (document.activeElement !== input && input.dataset.dirty !== 'true') input.value = value;
  }
  renderAdminPromos(data.promos || []);
  renderAdminCasePrizes(data.casePrizePools);
  $('admin-orders-section').querySelector('summary').textContent = `Заявки (${data.orders.length})`;
  $('admin-case-withdrawals-section').querySelector('summary').textContent = `Вывод бонусов (${data.caseWithdrawals.length})`;
  $('admin-prizes-section').querySelector('summary').textContent = `Призы кейса (${data.prizes.length})`;
  const orders = $('admin-orders'); orders.replaceChildren();
  if (!data.orders.length) orders.textContent = 'Активных заявок нет.';
  for (const order of data.orders) {
    const card = document.createElement('div'); card.className = 'admin-order'; card.dataset.orderId = order.id;
    const title = document.createElement('strong'); title.textContent = `#${order.public_code || order.id} · ${order.crypto_amount} ${order.asset}${order.asset === 'STARS' ? '' : ' · ' + (order.network || 'сеть не указана')}`;
    const info = document.createElement('p'); info.textContent = `${order.uah_amount} UAH · ${order.username ? '@'+order.username : order.user_id}`;
    const status = document.createElement('p'); status.className = 'admin-order-status'; status.textContent = order.status === 'waiting_admin' ? 'На проверке · чек приложен' : 'Ожидает оплаты · чек не загружен';
    const address = document.createElement('code'); address.textContent = order.recipient;
    const actions = document.createElement('div'); actions.className = 'admin-actions';
    if (order.has_receipt) actions.append(adminButton('Открыть чек', () => showAdminReceipt(order.id)));
    actions.append(adminButton('Подтвердить выдачу', () => adminOrderAction(order, 'complete'), 'success'), adminButton('Отклонить', () => adminOrderAction(order, 'reject'), 'danger'));
    if (order.customer?.reputation === 'blocked') card.classList.add('customer-blocked');
    card.append(title, info, status, address, adminCustomerProfile(order), actions); orders.append(card);
  }
  const recent = $('admin-recent-orders'); recent.replaceChildren();
  const recentSection = recent.parentElement;
  recentSection.classList.toggle('hidden', !data.recentOrders?.length);
  for (const order of data.recentOrders || []) {
    const row = document.createElement('div'); row.className = 'admin-order admin-recent-order';
    const title = document.createElement('strong'); title.textContent = `#${order.public_code || order.id} · ${order.crypto_amount} ${order.asset}`;
    const status = document.createElement('span'); status.className = `status ${order.status}`; status.textContent = labels[order.status] || order.status;
    const detail = document.createElement('p'); detail.textContent = `${fmt(order.uah_amount)} UAH · ${order.username ? '@'+order.username : order.user_id} · ID ${order.user_id}`;
    row.append(title,status,detail); recent.append(row);
  }
  const prizes = $('admin-prizes'); prizes.replaceChildren();
  if (!data.prizes.length) prizes.textContent = 'Призов на выдачу нет.';
  for (const prize of data.prizes) {
    const card = document.createElement('div'); card.className = 'admin-order';
    const title = document.createElement('strong'); title.textContent = `#${prize.id} · ${prize.prize_amount} ${prize.prize_asset}`;
    const info = document.createElement('p'); info.textContent = `Клиент ID ${prize.user_id}`;
    const address = document.createElement('code'); address.textContent = prize.payout_address;
    card.append(title, info, address, adminButton('Отправил приз', () => adminPrizeAction(prize), 'success')); prizes.append(card);
  }
  const withdrawals = $('admin-case-withdrawals'); withdrawals.replaceChildren();
  if (!data.caseWithdrawals.length) withdrawals.textContent = 'Запросов на вывод нет.';
  for (const item of data.caseWithdrawals) {
    const card = document.createElement('div'); card.className = 'admin-order';
    const title = document.createElement('strong'); title.textContent = `#${item.id} · ${prizeAmount(item.amount)} ${item.asset}`;
    const info = document.createElement('p'); info.textContent = `Клиент ID ${item.user_id}`;
    const address = document.createElement('code'); address.textContent = item.payout_address;
    const actions = document.createElement('div'); actions.className = 'admin-actions';
    actions.append(adminButton('Отправил бонусы',()=>adminCaseWithdrawalAction(item,'delivered'),'success'),adminButton('Отклонить',()=>adminCaseWithdrawalAction(item,'rejected'),'danger'));
    card.append(title,info,address,actions); withdrawals.append(card);
  }
}
async function showAdminReceipt(id) {
  try {
    const response = await fetch(`/api/admin/orders/${id}/receipt`, { headers:{'X-Telegram-Init-Data':tg?.initData || localInitData || ''} });
    if (!response.ok) throw new Error('Не удалось открыть чек.');
    if (adminReceiptUrl) URL.revokeObjectURL(adminReceiptUrl);
    adminReceiptUrl = URL.createObjectURL(await response.blob());
    $('admin-receipt-image').src = adminReceiptUrl;
    showOverlay($('admin-receipt-view'));
  } catch (error) { notice(error.message,true); }
}
async function searchAdminOrder() {
  const code=$('admin-order-code').value.trim();
  if (!/^\d{6}$/.test(code)) return notice('Введите шестизначный номер заявки.',true);
  const button=$('admin-order-search'); button.disabled=true;
  try {
    const {order}=await api(`/admin/orders/by-code/${code}`);
    const host=$('admin-order-search-result'); host.replaceChildren();
    const card=document.createElement('div'); card.className='admin-order search-order-result';
    const title=document.createElement('strong'); title.textContent=`#${order.public_code} · ${order.asset} · ${labels[order.status] || order.status}`;
    const info=document.createElement('p'); info.textContent=`${fmt(order.uah_amount)} UAH → ${order.crypto_amount} ${order.asset} · ${order.username ? '@'+order.username : order.user_id}`;
    const address=document.createElement('code'); address.textContent=order.recipient;
    const actions=document.createElement('div'); actions.className='admin-actions';
    if (order.has_receipt) actions.append(adminButton('Открыть чек',()=>showAdminReceipt(order.id)));
    if (['pending_payment','waiting_admin'].includes(order.status)) actions.append(adminButton('Подтвердить выдачу',()=>adminOrderAction(order,'complete'),'success'),adminButton('Отклонить',()=>adminOrderAction(order,'reject'),'danger'));
    card.append(title,info,address,adminCustomerProfile(order),actions); host.append(card);
  } catch(error) { $('admin-order-search-result').replaceChildren(); notice(error.message,true); }
  finally { button.disabled=false; }
}
const confirmAction = window.createConfirmationDialog($('action-confirm'));
async function adminOrderAction(order, action) {
  const delivered = order.asset === 'STARS' ? `купили ${order.crypto_amount} Stars для ${order.recipient}` : `отправили ${order.crypto_amount} ${order.asset} в сети ${order.network || 'не указана'} на ${order.recipient}`;
  const message = action === 'complete' ? `Подтвердите, что оплата #${order.id} поступила на карту и вы уже ${delivered}. Статус клиента станет «Выполнена».` : `Отклонить заявку #${order.id}? Статус клиента станет «Отклонена».`;
  if (!await confirmAction(message)) return;
  const activeCard = [...$('admin-orders').children].find(card => card.dataset.orderId === String(order.id));
  if (activeCard) for (const button of activeCard.querySelectorAll('button')) button.disabled = true;
  try {
    await api(`/admin/orders/${order.id}/${action}`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({verifiedPayment: action === 'complete'})});
    notice(action === 'complete' ? 'Заявка выполнена.' : 'Заявка отклонена.');
    $('admin-order-search-result').replaceChildren();
    await refreshAdmin();
    await refresh();
  } catch(error) {
    await refreshAdmin().catch(() => {});
    notice(error.message,true);
  }
}
async function adminPrizeAction(prize) {
  if (!await confirmAction(`Подтвердите, что вы отправили ${prize.prize_amount} ${prize.prize_asset} на ${prize.payout_address}.`)) return;
  try { await api(`/admin/cases/${prize.id}/deliver`, {method:'POST'}); notice('Приз отмечен как отправленный.'); await refreshAdmin(); }
  catch(error) { notice(error.message,true); }
}
async function adminCaseWithdrawalAction(item,action) {
  const question = action === 'delivered' ? `Подтвердите отправку ${prizeAmount(item.amount)} ${item.asset} на ${item.payout_address}.` : `Отклонить вывод #${item.id}? Сумма вернётся на бонусный баланс клиента.`;
  if (!await confirmAction(question)) return;
  try { await api(`/admin/case-withdrawals/${item.id}/${action}`,{method:'POST'}); notice(action === 'delivered' ? 'Вывод отмечен как отправленный.' : 'Вывод отклонён, баланс возвращён.'); await refreshAdmin(); await refreshCase(); }
  catch(error) { notice(error.message,true); }
}
tg?.ready(); tg?.expand();
document.querySelectorAll('[data-asset]').forEach(button => button.addEventListener('click', () => {
  asset = button.dataset.asset;
  document.querySelectorAll('[data-asset]').forEach(item => item.classList.toggle('selected', item === button));
  $('recipient').value = '';
  $('network').value = '';
  updateNetwork();
  updateQuote();
  if (!state?.rates?.prices?.[asset]?.usd_price && Date.now()-ratesLastAttemptAt>10000) refreshRates().catch(()=>{});
}));
$('network').addEventListener('change', () => { $('recipient').value = ''; updateNetwork(); });
$('amount').addEventListener('input', updateQuote);
$('mode-uah').addEventListener('click',()=>setQuoteMode('uah'));
$('mode-coin').addEventListener('click',()=>setQuoteMode('coin'));
$('stars-uah-input').addEventListener('input', updateStarsQuote);
$('stars-mode-uah').addEventListener('click',()=>setStarsQuoteMode('uah'));
$('stars-mode-stars').addEventListener('click',()=>setStarsQuoteMode('stars'));
$('stars-self').addEventListener('click', () => { if (state?.user.username) { $('stars-recipient').value = '@' + state.user.username; updateRecipientPreview(); } else notice('У вашего профиля нет username. Введите username получателя.', true); });
$('open-stars').addEventListener('click', () => showFlow('stars'));
$('open-crypto').addEventListener('click', () => showFlow('crypto'));
document.querySelectorAll('[data-back-home]').forEach(button => button.addEventListener('click', () => showFlow('home')));
$('tab-exchange').addEventListener('click', () => showFlow('home'));
$('daily-banner').addEventListener('click', () => showTab('box'));
$('tab-box').addEventListener('click', () => { if (state?.boxEnabled) showTab('box'); });
$('tab-account').addEventListener('click', () => showTab('account'));
$('admin-panel').addEventListener('click', () => showTab('admin'));
function openSupport() {
  const username = state?.supportUsername || 'TinerexSupportBot';
  const url = `https://t.me/${username}`;
  if (tg?.openTelegramLink) tg.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
$('profile-support').addEventListener('click', openSupport);
$('status-support').addEventListener('click', openSupport);
$('admin-back').addEventListener('click', () => showTab('account'));
document.querySelectorAll('[data-account-sheet]').forEach(button=>button.addEventListener('click',()=>openAccountSheet(button.dataset.accountSheet)));
$('account-sheet-close').addEventListener('click',closeAccountSheet);
$('account-sheet-backdrop').addEventListener('click',closeAccountSheet);
document.addEventListener('keydown',event=>{if(event.key==='Escape'){closeAccountSheet(); if(!$('admin-receipt-view').classList.contains('hidden')) $('admin-receipt-close').click();}});
$('admin-refresh').addEventListener('click', () => refreshAdmin().catch(error => notice(error.message,true)));
$('admin-order-search').addEventListener('click',searchAdminOrder);
$('admin-order-code').addEventListener('keydown',event=>{if(event.key==='Enter') searchAdminOrder();});
$('admin-receipt-close').addEventListener('click', () => { hideOverlay($('admin-receipt-view'),()=>{ $('admin-receipt-image').src = ''; if (adminReceiptUrl) URL.revokeObjectURL(adminReceiptUrl); adminReceiptUrl = null; }); });
$('back-exchange').addEventListener('click', () => showFlow(flow));
$('create-order').addEventListener('click', () => {
  const draft=currentCryptoDraft(), uahAmount=draft?.uahAmount, cryptoAmount=draft?.cryptoAmount;
  const recipient = $('recipient').value.trim();
  const network = asset === 'USDT' ? $('network').value : fixedNetworks[asset];
  if (!draft || recipient.length < 3 || !network) return notice('Проверьте сумму, сеть и адрес кошелька.', true);
  if (asset === 'USDT' && !({TRC20:/^T[1-9A-HJ-NP-Za-km-z]{33}$/,BEP20:/^0x[a-fA-F0-9]{40}$/,TON:/^(?:[UE]Q[A-Za-z0-9_-]{46}|0:[a-fA-F0-9]{64})$/}[network]?.test(recipient))) return notice('Адрес USDT не соответствует выбранной сети.',true);
  const limit=purchaseRange();
  if (cryptoAmount<limit.minCoin || cryptoAmount>limit.maxCoin) return notice(`Для ${asset} количество — от ${fmtCrypto(limit.minCoin)} до ${fmtCrypto(limit.maxCoin)} монет.`,true);
  if (!(cryptoAmount > 0)) return notice('Сумма слишком мала для выбранного актива.', true);
  pendingQuote = { requestId:crypto.randomUUID(), asset, network, uahAmount, recipient, expectedCryptoAmount:cryptoAmount, quoteMode, ...(quoteMode==='coin'?{desiredCryptoAmount:draft.desiredCryptoAmount}:{}) };
  $('review-crypto').textContent = `${fmtCrypto(cryptoAmount)} ${asset}`;
  $('review-uah').textContent = `${fmt(uahAmount)} UAH`;
  $('review-network').textContent = network;
  $('review-network-row').classList.remove('hidden');
  $('review-recipient-label').textContent = 'Кошелёк';
  $('review-recipient').textContent = recipient;
  showFlow('review');
});
$('create-stars-order').addEventListener('click', async () => {
  let draft=currentStarsDraft();
  let recipient = $('stars-recipient').value.trim();
  if (recipient && !recipient.startsWith('@')) recipient = '@' + recipient;
  if (!/^@[A-Za-z0-9_]{5,32}$/.test(recipient)) {
    $('stars-recipient-hint').textContent = 'Проверьте username: после @ нужны 5–32 символа латиницей, цифрами или _.';
    $('stars-recipient-hint').classList.add('invalid');
    $('stars-recipient').focus();
    return;
  }
  $('stars-recipient-hint').classList.remove('invalid');
  if (!draft) return notice(starsQuoteMode==='stars'?'Введите количество от 50 Stars.':'Введите сумму, достаточную для 50 Stars.', true);
  const button=$('create-stars-order'),key=starsQuoteKey();
  button.disabled=true;
  try { draft=await loadExactStarsQuote(); } catch(error) { notice(error.message,true); return; } finally { button.disabled=false; }
  if (key!==starsQuoteKey()) return;
  if (!draft.available) return notice('Введите сумму, достаточную для покупки 50 Stars.',true);
  const {uahAmount,stars}=draft;
  pendingQuote = { requestId:crypto.randomUUID(), asset:'STARS', network:'TELEGRAM', uahAmount, recipient, expectedCryptoAmount:stars, quoteMode:starsQuoteMode, ...(starsQuoteMode==='stars'?{desiredStars:stars}:{}) };
  $('stars-recipient').value = recipient;
  $('review-crypto').textContent = `${stars.toLocaleString('ru-RU')} Stars`;
  $('review-uah').textContent = `${fmt(uahAmount)} UAH`;
  $('review-network-row').classList.add('hidden');
  $('review-recipient-label').textContent = 'Получатель Stars';
  $('review-recipient').textContent = recipient;
  flow = 'stars';
  showFlow('review');
});
$('review-back').addEventListener('click', () => showFlow(flow));
$('stars-recipient').addEventListener('input', () => {
  $('stars-recipient-hint').textContent = '';
  $('stars-recipient-hint').classList.remove('invalid');
  updateRecipientPreview();
});
let recipientPreviewTimer,recipientPreviewVersion=0;
function updateRecipientPreview() {
  clearTimeout(recipientPreviewTimer);const version=++recipientPreviewVersion;
  const username=$('stars-recipient').value.trim().replace(/^@/,'');
  const preview=$('stars-recipient-preview'),photo=$('stars-recipient-photo');
  $('stars-recipient-input').classList.remove('has-recipient','has-avatar');$('stars-recipient-clear').hidden=true;
  preview.classList.add('hidden');photo.hidden=true;photo.removeAttribute('src');
  if(!/^[A-Za-z0-9_]{5,32}$/.test(username)) return;
  $('stars-recipient-name').textContent='@'+username;
  $('stars-recipient-letter').textContent=username[0].toUpperCase();
  $('stars-recipient-photo-status').textContent='Загружаем фото…';
  recipientPreviewTimer=setTimeout(()=>{
    const image=new Image();image.referrerPolicy='no-referrer';
    image.onload=()=>{if(version!==recipientPreviewVersion)return;photo.src=image.src;photo.hidden=false;preview.classList.remove('hidden');$('stars-recipient-input').classList.add('has-avatar');if(document.activeElement!==$('stars-recipient'))selectRecipientChip();$('stars-recipient-photo-status').textContent='Фото получателя загружено. Проверьте username перед оплатой.';};
    image.onerror=()=>{if(version===recipientPreviewVersion)$('stars-recipient-photo-status').textContent='Фото недоступно · проверьте username';};
    image.src=`https://t.me/i/userpic/320/${username}.jpg`;
  },450);
}
function selectRecipientChip() {
  if(!/^[A-Za-z0-9_]{5,32}$/.test($('stars-recipient').value.trim().replace(/^@/,'')))return;
  $('stars-recipient-preview').classList.remove('hidden');
  $('stars-recipient-input').classList.add('has-recipient');$('stars-recipient-clear').hidden=false;
}
$('stars-recipient').addEventListener('blur',selectRecipientChip);
$('stars-recipient').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$('stars-recipient').blur();}});
$('stars-recipient-clear').addEventListener('click',()=>{$('stars-recipient').value='';updateRecipientPreview();$('stars-recipient').focus();});
$('confirm-order').addEventListener('click', async () => { const button = $('confirm-order'); button.disabled = true; try { const data = await api('/orders', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(pendingQuote) }); state.orders = [data.order, ...(state.orders || []).filter(order => order.id !== data.order.id)]; renderHistory(state.orders); showPayment(data.order); refresh().catch(() => {}); } catch(error) { notice(error.message,true); if (error.message.includes('Курс изменился')) api('/rates').then(rates => { state.rates = rates; updateQuote(); updateStarsQuote(); showFlow(flow); }).catch(() => {}); } finally { button.disabled = false; } });
$('status-home').addEventListener('click', () => { hideOverlay($('status-view')); showTab('account'); setTimeout(()=>{openAccountSheet('history'); showNextReward();},410); });
$('reward-close').addEventListener('click',()=>finishReward());
$('reward-box').addEventListener('click',()=>finishReward(true));
$('copy-card').addEventListener('click', () => copy($('pay-card').textContent));
$('copy-ref').addEventListener('click', () => { if (state.botUsername) copy($('ref-link').textContent); });
$('share-ref').addEventListener('click', async () => {
  if (!state?.botUsername) return;
  const url=$('ref-link').textContent;
  const text='Звёзды взял — кешбек забрал. Друга позвал — кейс достал! 🎁 Покупайте звёзды и криптовалюту за гривны в TinerEX.';
  const shareLink=new URL('https://t.me/share/url');
  shareLink.searchParams.set('url',url);
  shareLink.searchParams.set('text',text);
  if (tg?.initData && typeof tg.shareMessage==='function' && (!tg.isVersionAtLeast || tg.isVersionAtLeast('8.0'))) {
    try {
      const prepared=await api('/referral/share',{method:'POST'});
      if (prepared.id) { tg.shareMessage(prepared.id); return; }
    } catch {}
  }
  if (tg?.initData && typeof tg.openTelegramLink==='function') {
    tg.openTelegramLink(shareLink.toString());
    return;
  }
  if (navigator.share) {
    try { await navigator.share({title:'TinerEX',text,url}); return; }
    catch (error) { if (error.name==='AbortError') return; }
  }
  window.location.assign(shareLink.toString());
});
function resetReceipt() {
  receiptPicker.clear();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('preview').removeAttribute('src');
  $('preview').classList.add('hidden');
  $('receipt-name').textContent = 'Прикрепить скриншот';
  $('clear-receipt').hidden = true;
  $('receipt').closest('.receipt-field').classList.remove('has-receipt');
  $('submit-receipt').disabled = true;
}
$('clear-receipt').onclick = resetReceipt;
const receiptPicker = window.createReceiptPicker({ onError: message => notice(message, true), onSelect: file => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $('preview').src = previewUrl;
  $('preview').classList.remove('hidden');
  $('receipt-name').textContent = file.name;
  $('clear-receipt').hidden = false;
  $('receipt').closest('.receipt-field').classList.add('has-receipt');
  $('submit-receipt').disabled = false;
}});
$('receipt').addEventListener('click', () => receiptPicker.open());
$('submit-receipt').addEventListener('click', async () => {
  const file = receiptPicker.file;
  if (!file || !activeOrder) return notice('Сначала выберите чек.', true);
  const button = $('submit-receipt'); button.disabled = true;
  $('receipt').disabled = $('clear-receipt').disabled = true;
  try { const body = new FormData(); body.append('receipt', file); const data=await api(`/orders/${activeOrder.id}/receipt`, { method: 'POST', body, suppressWarning:true }); resetReceipt(); state.orders = (state.orders || []).map(order => order.id === data.order.id ? data.order : order); renderHistory(state.orders); showSuccess(data.order,data.warning); refresh().catch(() => {}); }
  catch (error) { notice(error.message, true); } finally {
    button.disabled = !receiptPicker.file;
    $('receipt').disabled = $('clear-receipt').disabled = false;
  }
});
$('save-rate').addEventListener('click', async () => { const button=$('save-rate'); button.disabled=true; try { const data=await api('/admin/rate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usdUahRate:Number($('admin-rate').value)})}); state.rates=data.rates; delete $('admin-rate').dataset.dirty; updateQuote(); updateStarsQuote(); notice('Курс UAH/USDT сохранён.'); } catch(error) { notice(error.message,true); } finally { button.disabled=false; } });
$('admin-availability-toggle').addEventListener('click', async () => { const button=$('admin-availability-toggle'); button.disabled=true; try { const online = !(state.availability?.online && state.availability.until > Date.now()); const data=await api('/admin/availability',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({online})}); state.availability=data.availability; renderAvailability(data.availability); notice(online ? 'Вы онлайн на 8 часов.' : 'Вы офлайн.'); } catch(error) { notice(error.message,true); } finally { button.disabled=false; } });
for (const id of ['admin-card','admin-rate','admin-cashback']) $(id).addEventListener('input', () => { $(id).dataset.dirty = 'true'; });
$('save-card').addEventListener('click', async () => { const button=$('save-card'); button.disabled=true; try { const data=await api('/admin/card',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card:$('admin-card').value})}); state.card=data.card; $('admin-card').value=data.card; delete $('admin-card').dataset.dirty; notice('Карта для новых заявок сохранена.'); } catch(error) { notice(error.message,true); } finally { button.disabled=false; } });
$('promo-add').addEventListener('click', async () => {
  const button = $('promo-add'); button.disabled = true;
  try {
    await api('/admin/promos', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ title:$('promo-new-title').value, description:$('promo-new-description').value, cta:$('promo-new-cta').value, target:$('promo-new-target').value, position:Number($('promo-new-position').value) }) });
    $('promo-new-title').value = ''; $('promo-new-description').value = ''; notice('Баннер добавлен. Теперь можно загрузить изображение.'); await refresh(); await refreshAdmin();
  } catch(error) { notice(error.message,true); } finally { button.disabled = false; }
});
$('save-pricing').addEventListener('click', async () => { const button=$('save-pricing'); button.disabled=true; try { const data=await api('/admin/pricing',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cashbackPercent:Number($('admin-cashback').value)})}); state.rates=data.rates; delete $('admin-cashback').dataset.dirty; updateQuote(); updateStarsQuote(); notice('Кешбэк сохранён.'); } catch(error) { notice(error.message,true); } finally { button.disabled=false; } });
$('save-case-costs').addEventListener('click', async () => {
  const button = $('save-case-costs'); button.disabled = true;
  try {
    const costs = Object.fromEntries(paidBoxIds.map(id => [id, Number($(`admin-cost-${id}`).value)]));
    const result = await api('/admin/case-costs', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(costs) });
    for (const id of paidBoxIds) delete $(`admin-cost-${id}`).dataset.dirty;
    state.case.case_costs_tenths = result.costs; renderCase(state.case); notice('Цены кейсов сохранены.');
  } catch (error) { notice(error.message, true); } finally { button.disabled = false; }
});
for (const id of paidBoxIds) $(`admin-cost-${id}`).addEventListener('input', () => { $(`admin-cost-${id}`).dataset.dirty = 'true'; });
$('save-case-minimums').addEventListener('click',async()=>{
  const button=$('save-case-minimums'); button.disabled=true;
  try {
    const values=Object.fromEntries(prizeAssets.map(asset=>[asset,$(`admin-min-${asset}`).value.trim()]));
    await api('/admin/case-minimums',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
    for (const asset of prizeAssets) delete $(`admin-min-${asset}`).dataset.dirty;
    await refreshCase(); await refreshAdmin(); notice('Минималки сохранены.');
  } catch(error) { notice(error.message,true); } finally { button.disabled=false; }
});
for (const asset of prizeAssets) $(`admin-min-${asset}`).addEventListener('input',()=>{ $(`admin-min-${asset}`).dataset.dirty='true'; });
$('case-withdraw-cancel').addEventListener('click',()=>{ selectedWithdrawalAsset=null; $('case-withdraw-form').classList.add('hidden'); });
$('case-withdraw-submit').addEventListener('click',async()=>{
  if (!selectedWithdrawalAsset) return;
  const button=$('case-withdraw-submit'); button.disabled=true;
  try {
    const data=await api('/cases/withdraw',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({asset:selectedWithdrawalAsset,address:$('case-withdraw-address').value.trim()})});
    state.case=data.status; renderCase(data.status); selectedWithdrawalAsset=null; $('case-withdraw-form').classList.add('hidden'); notice(data.warning || `Вывод #${data.withdrawal.id} создан. Статус виден в кабинете.`,Boolean(data.warning));
  } catch(error) { notice(error.message,true); } finally { button.disabled=false; }
});
document.querySelectorAll('[data-box-id]').forEach(button => {
  button.addEventListener('click', () => {
    selectedBoxId = button.dataset.boxId;
    if (state?.case) renderCase(state.case);
    button.classList.remove('spring');
    void button.offsetWidth;
    button.classList.add('spring');
    openCaseSheet();
  });
  button.addEventListener('animationend', event => { if (event.animationName === 'box-spring') button.classList.remove('spring'); });
});
function prepareBoxScene() {
  if(lowPowerMode || boxRequestPending) return;
  const index=({daily:0,spark:1,pulse:2,legend:3,crown:4}[selectedBoxId] ?? 0);
  const frame=$('box-frame');
  if(frame.dataset.preparedCase===String(index) && frame.getAttribute('src')!=='about:blank') return;
  boxSceneReady=false; boxSceneFailed=false; boxSceneStarted=false;
  frame.dataset.preparedCase=String(index);
  $('box-player').classList.add('is-preparing');
  $('box-player').classList.remove('hidden');
  frame.classList.remove('hidden');
  frame.src=`./cases/three/index.html?embed=1&coinReward=1&case=${index}&v=20270102-eclipse`;
}
$('open-box').addEventListener('click', async () => {
  const button=$('open-box'); if (button.disabled || boxRequestPending) return; boxRequestPending=true; button.disabled=true; button.textContent='Готовим открытие…';
  caseMutationVersion++;
  caseAudio.unlock();
  const requestId=crypto.randomUUID();
  boxActiveId=selectedBoxId; boxAnimationFinished=false; boxOpening=null;
  $('box-reveal').classList.add('hidden'); $('box-result').classList.add('hidden'); $('box-result').classList.remove('is-open');
  $('box-player').classList.remove('has-result','is-preparing');
  $('box-progress').textContent='Открываем кейс…'; $('box-progress').hidden=false;
  closeCaseSheet(); showOverlay($('box-player'));
  if (lowPowerMode || boxSceneFailed) playBoxFallback();
  else if (boxSceneReady) startBoxSceneIfReady();
  else boxLoadTimer=setTimeout(playBoxFallback,3000);
  try {
    const result=await api('/cases/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId,boxId:selectedBoxId})});
    state.case=result.status; renderCase(result.status); button.disabled=true; button.textContent='Готовим открытие…';
    boxOpening=result.opening;
    const isGift=Boolean(result.opening.gift_id);
    $('box-prize').textContent=isGift?`Ваш подарок — ${result.opening.gift_name}!`:`Вы получили ${prizeAmount(result.opening.prize_amount)} ${result.opening.prize_asset}`;
    $('box-reveal-prize').textContent=isGift?result.opening.gift_name:`${prizeAmount(result.opening.prize_amount)} ${result.opening.prize_asset}`;
    $('box-prize-description').textContent=isGift?'Подарок сохранён в инвентаре. Продайте его за REX или выведите в Telegram.':'Приз добавлен в ваш бонусный баланс.';
    $('box-account').textContent=isGift?'В инвентарь':'Посмотреть баланс';
    setBoxRevealPrize(result.opening.prize_asset,result.opening.gift_id);
    $('box-credited').classList.remove('hidden'); $('box-legacy-claim').classList.add('hidden');
    if(boxAnimationFinished) showBoxPrize();
  } catch(error) {
    closeBox();
    button.textContent='Испытать удачу'; notice(error.message,true); refreshCase().catch(()=>{});
  }
});
$('box-frame').addEventListener('load',()=>{ try { const style=$('box-frame').contentDocument.createElement('style'); style.textContent='#result{display:none!important}'; $('box-frame').contentDocument.head.append(style); } catch {} });
function startBoxSceneIfReady() {
  if (!boxRequestPending || !boxSceneReady || boxSceneStarted || boxSceneFailed) return;
  boxSceneStarted=true; clearTimeout(boxLoadTimer);
  armBoxPlaybackTimeout();
  closeCaseSheet(); $('box-player').classList.remove('is-preparing'); showOverlay($('box-player'));
  const index=({daily:0,spark:1,pulse:2,legend:3,crown:4}[boxActiveId] ?? 0);
  requestAnimationFrame(()=>{ if(boxRequestPending && !$('box-frame').classList.contains('hidden')) $('box-frame').contentWindow.postMessage({type:'gacha-open',index,prizeId:'stars-1'},location.origin); });
}
function armBoxPlaybackTimeout() {
  clearTimeout(boxLoadTimer);
  if (!document.hidden && boxSceneStarted && !boxSceneFailed && $('box-reveal').classList.contains('hidden')) {
    boxLoadTimer = setTimeout(playBoxFallback, 15000);
  }
}
document.addEventListener('visibilitychange', () => { if (boxSceneStarted) armBoxPlaybackTimeout(); });
function showBoxPrize() {
  boxAnimationFinished=true;
  clearTimeout(boxLoadTimer);
  if (!boxOpening) return;
  clearTimeout(boxRevealTimer);
  $('box-progress').hidden=true;
  $('box-reveal').classList.remove('hidden');
  boxRevealTimer=setTimeout(()=>{ if (boxOpening) {
    $('box-player').classList.add('has-result'); showOverlay($('box-result'));
  } },1400);
}
function finishBoxAnimation() {
  $('box-progress').textContent='Подтверждаем приз…';
  showBoxPrize();
}
function playBoxFallback() {
  if (!boxRequestPending || !$('box-reveal').classList.contains('hidden') || !$('box-fallback').classList.contains('hidden')) return;
  clearTimeout(boxLoadTimer); boxSceneFailed=true;
  $('box-frame').classList.add('hidden'); $('box-frame').src='about:blank';
  $('box-player').classList.remove('is-preparing');
  const art = ({daily:'spark-white',spark:'spark',pulse:'pulse',legend:'legend',crown:'legend'}[boxActiveId] || 'spark-white');
  const imageUrl = new URL(boxActiveId==='legend'?'./assets/storefront/eclipse.jpg?v=green':`./cases/cards/${art}-front.jpg`, document.baseURI);
  $('box-fallback').style.setProperty('--chest-image', `url("${imageUrl.href}")`);
  $('box-fallback').classList.remove('hidden');
  closeCaseSheet(); showOverlay($('box-player'));
  if (!reducedMotion.matches) caseAudio.cue('charge');
  clearTimeout(boxFallbackTimer);
  boxFallbackTimer = setTimeout(() => {
    caseAudio.cue('burst');
    boxFallbackTimer = setTimeout(() => { caseAudio.cue('prize'); finishBoxAnimation(); }, reducedMotion.matches ? 120 : 850);
  }, reducedMotion.matches ? 180 : 1700);
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin || event.source!==$('box-frame').contentWindow || $('box-frame').classList.contains('hidden') || boxSceneFailed) return;
  if(event.data?.type==='gacha-ready') { boxSceneReady=true; startBoxSceneIfReady(); }
  if(event.data?.type==='gacha-low-performance' && !boxRequestPending) {
    // Slow idle frames do not disable the original opening animation.
    document.body.classList.add('low-power');
  }
  if(event.data?.type==='gacha-audio') caseAudio.cue(event.data.cue, event.data.index);
  if(event.data?.type==='gacha-audio' && event.data.cue==='burst') armBoxPlaybackTimeout();
  if(event.data?.type==='gacha-audio' && event.data.cue==='prize') finishBoxAnimation();
  if(event.data?.type==='gacha-error') { boxSceneFailed=true; if(boxRequestPending) playBoxFallback(); }
});
function closeBox(){ caseAudio.stop(); clearTimeout(boxRevealTimer); clearTimeout(boxLoadTimer); clearTimeout(boxFallbackTimer); boxOpening=null; boxRequestPending=false; boxSceneReady=false; boxSceneFailed=false; boxSceneStarted=false; if(state?.case) renderCase(state.case); hideOverlay($('box-player'),()=>{ $('box-player').classList.remove('is-preparing','has-result'); $('box-reveal').classList.add('hidden'); $('box-result').classList.add('hidden'); $('box-result').classList.remove('is-open'); $('box-fallback').classList.add('hidden'); $('box-frame').classList.add('hidden'); $('box-frame').src='about:blank'; showNextReward(); }); }
$('box-sound').addEventListener('click',()=>{ boxMuted=!boxMuted; caseAudio.setMuted(boxMuted); caseAudio.unlock(); $('box-sound').setAttribute('aria-pressed',String(!boxMuted)); $('box-sound').setAttribute('aria-label',boxMuted?'Включить звук':'Выключить звук'); try { localStorage.setItem('tinerex-box-muted',boxMuted?'1':'0'); } catch {} });
$('box-sound').setAttribute('aria-pressed',String(!boxMuted));
$('box-sound').setAttribute('aria-label',boxMuted?'Включить звук':'Выключить звук');
$('box-close').addEventListener('click',closeBox);
$('box-account').addEventListener('click',()=>{ const pane=boxOpening?.gift_id?'inventory':'bonuses'; closeBox(); showTab('account'); setTimeout(()=>openAccountSheet(pane),410); });
const isTextField = element => element?.matches?.('textarea,input:not([type="file"]):not([type="checkbox"]):not([type="radio"])');
document.addEventListener('focusin', event => { if (isTextField(event.target)) document.body.classList.add('keyboard-open'); });
document.addEventListener('focusout', () => requestAnimationFrame(() => { if (!isTextField(document.activeElement)) document.body.classList.remove('keyboard-open'); }));
document.addEventListener('pointerdown', event => {
  const active=document.activeElement;
  if (isTextField(active) && !event.target.closest('input,textarea,select,[contenteditable="true"]')) active.blur();
}, {capture:true});
$('box-done').addEventListener('click',async()=>{ if (!boxOpening) return; const button=$('box-done'); button.disabled=true; try { const data=await api(`/cases/${boxOpening.id}/wallet`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address:$('box-wallet').value.trim()})}); state.case=data.status; renderCase(data.status); notice(`Адрес привязан к выигрышу #${boxOpening.id}. Приз ожидает выдачи.`); closeBox(); } catch(error) { notice(error.message,true); } finally { button.disabled=false; } });
setupAssetPriceControls();
setupPurchaseLimitsSection();
setupPromoSection();
setupBuyRateSection();
setupRexGrantSection();
setupSalesStatsSection();
setupPurchasesSection();
setupAdminSections();
const salesStatsSection=$('sales-stats-content').closest('details');
salesStatsSection.addEventListener('toggle',()=>{if(salesStatsSection.open)refreshSalesStats();});
salesStatsSection.querySelectorAll('[data-days]').forEach(button=>button.addEventListener('click',()=>{salesStatsDays=Number(button.dataset.days);salesStatsSection.querySelectorAll('[data-days]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));refreshSalesStats();}));
setupPagesAdmin();
setupAccountSheets();
$('gift-admin-refresh').addEventListener('click',()=>refreshGiftAdmin(true).catch(error=>notice(error.message,true)));
$('gift-retry-check').addEventListener('click',()=>checkGiftRetries().catch(error=>notice(error.message,true)));
$('admin-gift-orders').closest('details')?.addEventListener('toggle',event=>{if(event.currentTarget.open) refreshGiftAdmin().catch(error=>notice(error.message,true));});
$('refresh').addEventListener('click', () => refresh().catch(error => notice(error.message, true)));

const tourDialog = $('tab-tour');
const tourFlag = 'tinerex_tab_tour_seen';
const tourCloud = tg?.initData && tg.isVersionAtLeast?.('6.9') ? tg.CloudStorage : null;
let cloudTourSeen = false;
try {
  tourCloud?.getItem(tourFlag, (error, value) => { cloudTourSeen = !error && value === '1'; });
} catch { /* Some Telegram clients only support local storage. */ }

function startTabTour({ replay = false } = {}) {
  if (!state || tourDialog.open || !tourDialog.showModal) return;
  const key = tourFlag + ':' + state.user.tg_id;
  if (!replay) {
    if (cloudTourSeen) return;
    try { if (localStorage.getItem(key) === '1') return; } catch {}
  }
  const returnScroll = window.scrollY;
  const steps = [
    { tab: 'exchange', title: 'Главная', text: 'Выберите Telegram Stars или криптовалюту. Укажите получателя и сумму, проверьте заявку, затем оплатите и прикрепите чек. Статус покупки появится в профиле.' },
    ...(state.boxEnabled ? [{ tab: 'box', title: 'Удача', text: '«Сияние» доступно бесплатно раз в 24 часа. Нажмите на кейс, чтобы посмотреть возможные награды и стоимость открытия. Платные кейсы открываются за REX.' }] : []),
    { tab: 'account', target: '.cashback-card', title: 'Ваш баланс REX', text: 'REX — бонусные монеты приложения. Они начисляются после выполнения покупки. Баланс находится в разделе «Мой профиль», а потратить монеты можно на кейсы в «Удаче».' },
    { tab: 'account', target: '[data-account-sheet="inventory"]', title: 'Ваши подарки', text: 'Выигранные подарки хранятся в «Инвентаре». Подарок можно продать за указанное количество REX или запросить отправку в Telegram. Если подарок в очереди, его статус появится на карточке.' },
    { tab: 'account', target: '[data-account-sheet="history"]', title: 'История заявок', text: 'Здесь находятся ваши покупки и их статусы. К неоплаченной заявке можно вернуться. Выпавшие награды ищите отдельно в «Истории моих выигрышей».' },
    { tab: 'account', target: '[data-account-sheet="referrals"]', title: 'Приглашайте друзей', text: 'Поделитесь ссылкой из раздела «Рефералы». За каждых трёх новых пользователей, впервые открывших приложение по вашей ссылке, вы получите дополнительное открытие «Сияния». Покупка не требуется, ежедневный таймер сохраняется.' },
    { tab: 'account', target: '#profile-support', title: 'Мы рядом', text: 'Если нужна помощь, откройте «Поддержку» и опишите свою проблему. Обучение можно повторить в любое время через кнопку «Обучение» в профиле.' }
  ];
  let index = -1;
  let closing = false;
  let switching = false;
  let confirmingSkip = false;
  const tip = tourDialog.querySelector('.tour-tip');
  let typingFrame = 0;
  let trackingFrame = 0;
  let lastHighlight = '';
  let entranceAnimation;
  function typeText(message) {
    cancelAnimationFrame(typingFrame);
    $('tour-transcript').textContent = message;
    const typed = $('tour-typed');
    if (!message) {
      typed.textContent = message;
      return;
    }
    const letters = Array.from(message);
    const output = document.createTextNode('');
    typed.replaceChildren(output);
    const start = performance.now();
    const interval = 24;
    let shown = 0;
    function tick(now) {
      const count = Math.min(letters.length, 1 + Math.floor(Math.max(0, now - start) / interval));
      if (count > shown) output.appendData(letters.slice(shown, count).join(''));
      shown = count;
      if (shown < letters.length) typingFrame = requestAnimationFrame(tick);
    }
    typingFrame = requestAnimationFrame(tick);
  }
  function trackHighlight() {
    const step=steps[index];
    if(step && !confirmingSkip) {
      const target=step.target?document.querySelector(step.target):$('tab-'+step.tab).firstElementChild;
      const rect=target.getBoundingClientRect(),spot=$('tour-spot');
      const geometry=[index,rect.left,rect.top,rect.width,rect.height].join(':');
      if(geometry!==lastHighlight){Object.assign(spot.style,{left:(rect.left-4)+'px',top:(rect.top-4)+'px',width:(rect.width+8)+'px',height:(rect.height+8)+'px',borderRadius:step.target?getComputedStyle(target).borderRadius:'50%'});lastHighlight=geometry;}
    }
    if(!closing)trackingFrame=requestAnimationFrame(trackHighlight);
  }
  function position() {
    const step = steps[index];
    const width = tourDialog.clientWidth, height = tourDialog.clientHeight;
    tip.style.maxHeight = Math.max(120, height - 32) + 'px';
    let center = width / 2, top = (height - tip.offsetHeight) / 2;
    if (step && !confirmingSkip) {
      const target = step.target ? document.querySelector(step.target) : $('tab-' + step.tab).firstElementChild;
      let rect = target.getBoundingClientRect();
      if(step.target) {
        // Reserve separate regions for the highlighted card and the tip. The invisible
        // transcript reserves the final text height before the typewriter starts.
        tip.style.maxHeight = Math.max(150, height - rect.height - 52) + 'px';
        top = height - tip.offsetHeight - 16;
        const desiredTop = Math.max(12, (top - 20 - rect.height) / 2);
        window.scrollBy({top:rect.top-desiredTop,behavior:'instant'});
        rect = target.getBoundingClientRect();
      } else {
        tip.style.maxHeight = Math.max(150, rect.top - 32) + 'px';
        top = rect.top - 16 - tip.offsetHeight;
      }
      const targetCenter = rect.left + rect.width / 2;
      tourDialog.style.setProperty('--tour-x', targetCenter + 'px');
      tourDialog.style.setProperty('--tour-y', (rect.top + rect.height / 2) + 'px');
      tourDialog.style.setProperty('--tour-width', (rect.width + 8) + 'px');
      tourDialog.style.setProperty('--tour-height', (rect.height + 8) + 'px');
      tourDialog.style.setProperty('--tour-radius', step.target ? '19px' : '50%');
    }
    const left = Math.max(12, Math.min(center - tip.offsetWidth / 2, width - tip.offsetWidth - 12));
    tourDialog.style.setProperty('--tip-left', left + 'px');
    tourDialog.style.setProperty('--tip-top', Math.max(12, Math.min(top, height - tip.offsetHeight - 12)) + 'px');
  }
  function render() {
    const step = steps[index];
    const welcome = !step;
    tourDialog.classList.toggle('welcome', welcome);
    tourDialog.classList.toggle('confirming', confirmingSkip);
    if (step) {
      const tab = $(step.tab + '-tab');
      const changingTab = tab.classList.contains('hidden');
      showTab(step.tab, { preview: true });
      if (changingTab && !reducedMotion.matches) tab.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: 'ease-out' });
      if (step.target) document.querySelector(step.target).scrollIntoView({ block: 'center', behavior: 'instant' });
      else window.scrollTo(0, 0);
    }
    $('tour-title').textContent = confirmingSkip ? 'Вы уверены, что хотите пропустить обучение?' : step?.title || 'Добро пожаловать в TinerEX!';
    typeText(confirmingSkip ? '' : step?.text || 'Добро пожаловать в версию 2.0. Покажем, как оформить покупку, пользоваться REX, находить подарки и следить за заявками.');
    $('tour-text').hidden = confirmingSkip;
    $('tour-step').hidden = welcome || confirmingSkip;
    $('tour-spot').disabled = confirmingSkip;
    $('tour-spot').hidden = confirmingSkip;
    tip.classList.toggle('confirm-skip', confirmingSkip);
    $('tour-step').textContent = (index + 1) + ' / ' + steps.length;
    $('tour-back').hidden = confirmingSkip;
    $('tour-back').disabled = welcome;
    $('tour-skip').textContent = confirmingSkip ? 'Да, уверен(а)' : 'Закрыть';
    $('tour-next').textContent = confirmingSkip ? 'Нет, продолжить обучение' : welcome ? 'Начать' : index === steps.length - 1 ? 'Готово' : 'Продолжить';
    $('tour-text').scrollTop = 0;
    position();
  }
  async function transition(change) {
    if (closing || switching) return;
    switching = true;
    cancelAnimationFrame(typingFrame);
    entranceAnimation?.cancel();
    const animate = typeof tip.animate === 'function';
    const fadeOnly = reducedMotion.matches;
    try {
      if (animate) await tip.animate([{ opacity: 1 }, { opacity: 0, transform: fadeOnly ? 'none' : 'translateY(-5px)' }], { duration: fadeOnly ? 90 : 140, easing: 'ease-in' }).finished;
      change();
      render();
      if (animate) entranceAnimation = tip.animate([{ opacity: 0, transform: fadeOnly ? 'none' : 'translateY(9px)' }, { opacity: 1, transform: 'none' }], { duration: fadeOnly ? 140 : 320, easing: 'ease-out' });
    } finally { switching = false; }
  }
  function finish() {
    if (closing || switching) return;
    closing = true;
    cancelAnimationFrame(typingFrame);
    cancelAnimationFrame(trackingFrame);
    try { localStorage.setItem(key, '1'); } catch {}
    try { tourCloud?.setItem(tourFlag, '1', () => {}); } catch {}
    tourDialog.classList.add('leaving');
    // После обучения всегда возвращаем на главную: страница под окном плавно меняется, пока оно гаснет.
    showFlow('home');
    const homeHost = $('exchange-tab');
    if (!reducedMotion.matches && typeof homeHost.animate === 'function') homeHost.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.22,.8,.3,1)' });
    setTimeout(() => {
      window.removeEventListener('resize', position);
      tourDialog.close();
      document.body.classList.remove('tour-open');
      $('tab-exchange').focus({ preventScroll: true });
      showNextReward();
    }, reducedMotion.matches ? 0 : 240);
  }
  function next() {
    if (closing || switching) return;
    if (confirmingSkip) return confirmSkip(false);
    if (index === steps.length - 1) return finish();
    transition(() => { index++; });
  }
  function confirmSkip(show) {
    transition(() => {
      confirmingSkip = show;
      $(show ? 'tour-next' : 'tour-skip').focus({ preventScroll: true });
    });
  }
  $('tour-next').onclick = $('tour-spot').onclick = next;
  $('tour-back').onclick = () => {if(index>=0 && !confirmingSkip)transition(()=>{index--;});};
  $('tour-skip').onclick = () => confirmingSkip ? finish() : confirmSkip(true);
  tourDialog.oncancel = event => { event.preventDefault(); confirmSkip(!confirmingSkip); };
  document.body.classList.add('tour-open');
  tourDialog.classList.remove('leaving');
  if (replay) showFlow('home');
  tourDialog.showModal();
  render();
  trackHighlight();
  window.addEventListener('resize', position);
}
$('replay-tour').addEventListener('click', () => startTabTour({ replay: true }));

// Плашка с каналом TinerEX News: плавно появляется при каждом входе. Чтобы убрать, поставьте false.
const SHOW_NEWS_PROMO=true;
const NEWS_CHANNEL_URL='https://t.me/tinerexnews';
function showNewsPromo() {
  const dialog=$('news-promo');
  if (!SHOW_NEWS_PROMO||dialog.open||!dialog.showModal) return false;
  if ($('tab-tour').open) {$('tab-tour').addEventListener('close',()=>{if(!showNewsPromo())showNextReward();},{once:true});return true;}
  dialog.showModal();
  requestAnimationFrame(()=>requestAnimationFrame(()=>dialog.classList.add('is-visible')));
  return true;
}
function closeNewsPromo() {
  const dialog=$('news-promo');
  if (!dialog.open) return;
  dialog.classList.remove('is-visible');
  setTimeout(()=>{if(dialog.open)dialog.close();},260);
}
$('news-promo').addEventListener('close',()=>{$('news-promo').classList.remove('is-visible');showNextReward();});
$('news-promo').addEventListener('click',event=>{if(event.target===$('news-promo'))closeNewsPromo();});
$('news-promo').addEventListener('cancel',event=>{event.preventDefault();closeNewsPromo();});
$('news-promo-close').addEventListener('click',closeNewsPromo);
$('news-promo-x').addEventListener('click',closeNewsPromo);
$('news-promo-join').addEventListener('click',()=>{
  if (tg?.openTelegramLink) tg.openTelegramLink(NEWS_CHANNEL_URL);
  else window.open(NEWS_CHANNEL_URL,'_blank','noopener,noreferrer');
  closeNewsPromo();
});
const splashStartedAt = performance.now();
async function openSession() {
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 11000);
    try { return await refresh('/session', { signal: controller.signal }); }
    catch (error) {
      if (error.status === 401 || error.status === 403) {
        $('session-bot').hidden = false;
        throw new Error('Откройте приложение заново из Telegram для подтверждения входа.');
      }
      const temporary = error.name === 'AbortError' || error instanceof TypeError || error.status >= 500 || error.status === 429;
      if (!temporary || attempt === 1) throw error;
    } finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
openSession().then(() => {
  if(maintenanceActive)return;
  const splash = $('app-splash');
  const wait = Math.max(0, 1100 - (performance.now() - splashStartedAt));
  setTimeout(() => {
    splash.classList.remove('is-error','is-slow');
    splash.classList.add('is-complete');
    setTimeout(() => {
      document.body.classList.remove('app-loading');
      splash.classList.add('is-leaving');
      setTimeout(() => {
        splash.remove();
        startTabTour();
        showNewsPromo();
        showNextReward();
        refresh().catch(error => notice(`Данные кабинета пока не загрузились: ${error.message}`,true));
      }, 480);
    }, 180);
  }, wait);
}).catch(error => window.tinerexSplashError(error.message === 'Failed to fetch' ? 'Не удалось связаться с сервером. Проверьте интернет.' : error.message || 'Не удалось загрузить приложение.'));
setInterval(() => { if (!document.hidden && state && !maintenanceActive) { refresh().catch(() => {}); if (!$('admin-tab').classList.contains('hidden') && !document.querySelector('.customer-profile[open]')) refreshAdmin().catch(() => {}); } }, 60000);
document.addEventListener('visibilitychange',()=>{if (!document.hidden && state) { refresh().catch(()=>{}); if (!$('admin-tab').classList.contains('hidden') && !document.querySelector('.customer-profile[open]')) refreshAdmin().catch(()=>{}); }});


setInterval(() => {
  if (document.hidden || !state || maintenanceActive || ($('account-tab').classList.contains('hidden') && $('box-tab').classList.contains('hidden'))) return;
  refreshCase().catch(() => {});
}, 15000);



function setMaintenanceScreen(enabled) {
  if(enabled&&state?.isAdmin)return;
  if(!enabled&&maintenanceActive){location.reload();return;}
  maintenanceActive=enabled;
  $('maintenance-screen').hidden=!enabled;
  document.body.classList.toggle('maintenance-active',enabled);
  document.querySelector('main.shell').inert=enabled;
  if(enabled){
    document.activeElement?.blur?.();
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
    document.body.classList.remove('app-loading');
    $('maintenance-close').focus({preventScroll:true});
  }
}
function renderMaintenanceAdmin(enabled) {
  const button=$('admin-maintenance-toggle');button.setAttribute('aria-checked',String(enabled));
  $('admin-maintenance-state').textContent=enabled?'Включены — доступ только у администраторов.':'Выключены — приложение доступно.';
}
$('admin-maintenance-toggle').addEventListener('click',async()=>{
  if(!state?.isAdmin)return;
  const button=$('admin-maintenance-toggle'),enabled=button.getAttribute('aria-checked')!=='true';button.disabled=true;
  try{
    const result=await api('/admin/maintenance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled})});
    renderMaintenanceAdmin(result.maintenance);notice(result.maintenance?'Технические работы включены. Доступ администраторов сохранён.':'Технические работы выключены.');
  }catch(error){notice(error.message,true);refreshAdmin().catch(()=>{});}finally{button.disabled=false;}
});
$('maintenance-close').addEventListener('click',()=>{if(tg?.close)tg.close();else window.close();});
setInterval(()=>{if(pagesMode&&!document.hidden&&state&&!state.isAdmin)api('/maintenance').catch(()=>{});},15000);
document.addEventListener('visibilitychange',()=>{if(pagesMode&&!document.hidden&&state&&!state.isAdmin)api('/maintenance').catch(()=>{});});
