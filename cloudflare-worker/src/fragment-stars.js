const origin = 'https://fragment.com';
const lifetime = 120000;
export const starsFeeUah = 3;
const starsRange = rate => ({min:Math.max(50,Number(rate?.limits?.STARS?.minCoin)||50),max:Math.min(10000000,Number(rate?.limits?.STARS?.maxCoin)||10000000)});
let session, sessionFlight;
const quotes = new Map(), flights = new Map();
const unavailable = () => new Error('Цена Stars на Fragment временно недоступна. Попробуйте позже.');

function priceFromHtml(html) {
  const usd = /class="[^"]*icon-usd[^"]*">([\d,.]+)</.exec(html)?.[1];
  const ton = /class="[^"]*icon-ton[^"]*">([\s\S]*?)<\/div>/.exec(html)?.[1];
  const price = {usd:Number(usd?.replaceAll(',','')),ton:Number(ton?.replace(/<[^>]+>/g,'').replaceAll(',',''))};
  if (!(price.usd>0) || !(price.ton>0) || !Number.isFinite(price.usd) || !Number.isFinite(price.ton)) throw unavailable();
  return price;
}
async function loadSession() {
  if (session?.until>Date.now()) return session;
  if (sessionFlight) return sessionFlight;
  sessionFlight=(async()=>{
    const response=await fetch(`${origin}/stars/buy`,{signal:AbortSignal.timeout(8000),headers:{Accept:'text/html'}});
    if (!response.ok) throw unavailable();
    const html=await response.text();
    const hash=/api\?hash=([a-zA-Z0-9]+)/.exec(html)?.[1];
    const cookieHeaders=response.headers.getSetCookie?.() || [response.headers.get('set-cookie') || ''];
    const cookie=cookieHeaders.flatMap(value=>value.split(/,(?=\s*[^;,=\s]+=)/)).map(value=>value.trim().split(';')[0]).filter(Boolean).join('; ');
    const first=/<input[^>]+name="stars"[^>]+value="50"[^>]*>([\s\S]*?)<\/label>/.exec(html)?.[1];
    if (!hash || !cookie || !first) throw unavailable();
    session={hash,cookie,base:priceFromHtml(first),until:Date.now()+lifetime};
    quotes.clear();
    quotes.set(50,{...session.base,until:session.until});
    return session;
  })().finally(()=>{sessionFlight=null;});
  return sessionFlight;
}
export async function fragmentStarsPrice(quantity) {
  if (!Number.isSafeInteger(quantity) || quantity<50 || quantity>10000000) throw new Error('Введите от 50 до 10 000 000 Stars.');
  const current=await loadSession();
  const cached=quotes.get(quantity);
  if (cached?.until>Date.now()) return {usd:cached.usd,ton:cached.ton};
  if (flights.has(quantity)) return flights.get(quantity);
  const pending=(async()=>{
    const response=await fetch(`${origin}/api?hash=${current.hash}`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Cookie:current.cookie,Origin:origin,Referer:`${origin}/stars/buy`,'X-Requested-With':'XMLHttpRequest'},body:new URLSearchParams({method:'updateStarsPrices',stars:'50',quantity:String(quantity)}),signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw unavailable();
    const result=await response.json();
    if (result.error || typeof result.cur_price!=='string') { session=null; throw unavailable(); }
    const price=priceFromHtml(result.cur_price);
    if (quotes.size>=200) quotes.delete(quotes.keys().next().value);
    quotes.set(quantity,{...price,until:current.until});
    return price;
  })().finally(()=>flights.delete(quantity));
  flights.set(quantity,pending);
  return pending;
}
export async function fragmentStarsRate() {
  const price=await fragmentStarsPrice(50);
  return {starsUsdtPerStar:price.usd/50,starsFeeUah,starsPriceSource:'fragment',starsPricingVersion:3};
}
export async function fragmentQuoteStars(raw,rate) {
  if (!/^\d{1,8}$/.test(String(raw))) throw new Error('Введите целое количество Stars.');
  const stars=Number(raw),range=starsRange(rate);
  if (stars<range.min || stars>range.max) throw new Error(`Для Stars в одной заявке — от ${range.min} до ${range.max} Stars.`);
  if (rate.starsPromoUah>0) {
    // Manual promo price: no Fragment call, no USD rate; the flat fee stays.
    if (stars<50 || stars>10000000) throw new Error('Введите от 50 до 10 000 000 Stars.');
    const promoAmount=Math.ceil(stars*rate.starsPromoUah*100-1e-7)/100+starsFeeUah;
    if (promoAmount>10000000) throw new Error('Сумма в UAH выходит за допустимые пределы.');
    return {uahAmount:Math.round(promoAmount*100)/100,stars,available:true};
  }
  const price=await fragmentStarsPrice(stars);
  const uahAmount=Math.ceil(price.usd*rate.sellUsdUah*100-1e-7)/100+starsFeeUah;
  if (!(rate.sellUsdUah>0) || uahAmount>10000000) throw new Error('Сумма в UAH выходит за допустимые пределы.');
  return {uahAmount:Math.round(uahAmount*100)/100,stars,available:true};
}
export async function fragmentQuoteUah(uah,rate) {
  const unit=rate.starsPromoUah>0?rate.starsPromoUah:(await fragmentStarsRate()).starsUsdtPerStar*rate.sellUsdUah;
  if (!Number.isFinite(uah) || uah<=starsFeeUah || uah>10000000 || !(unit>0)) throw new Error('Введите сумму, достаточную для покупки 50 Stars.');
  const range=starsRange(rate);
  let stars=Math.min(10000000,Math.floor((uah-starsFeeUah)/unit));
  if (stars<range.min) return {uahAmount:uah,stars:0,available:false};
  if (stars>range.max) throw new Error(`Максимум — ${range.max} Stars за заявку.`);
  // Fragment rounds the displayed USD price to cents. Check the boundary against
  // its actual calculator rather than trusting a rounded unit-price estimate.
  let quote=await fragmentQuoteStars(stars,rate);
  for(let tries=0;quote.uahAmount>uah && tries<4;tries++) quote=await fragmentQuoteStars(--stars,rate);
  if (quote.uahAmount>uah) throw unavailable();
  for(let tries=0;stars<range.max && tries<4;tries++) {
    const next=await fragmentQuoteStars(stars+1,rate);
    if (next.uahAmount>uah) break;
    stars++;
    quote=next;
  }
  return {...quote,stars,available:stars>=range.min};
}
