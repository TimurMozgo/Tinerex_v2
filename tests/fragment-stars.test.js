import test from 'node:test';
import assert from 'node:assert/strict';
const htmlPrice=usd=>`<div class="tm-value icon-usd">${usd}</div><div class="icon-ton">1<span>.2345</span></div>`;

test('Fragment quotes preserve its rounding and charge exactly 2 UAH per order',async()=>{
  const source=await import('../cloudflare-worker/src/fragment-stars.js?rounding');
  const original=globalThis.fetch,calls=[];
  globalThis.fetch=async(url,options={})=>{
    calls.push(String(url));
    if(String(url).endsWith('/stars/buy')) return new Response(`<input name="stars" value="50">${htmlPrice('0.75')}</label>api?hash=publichash`,{headers:{'Set-Cookie':'stel_ssid=anonymous; Secure; HttpOnly'}});
    assert.equal(options.headers.Cookie,'stel_ssid=anonymous');
    const input=new URLSearchParams(options.body),quantity=Number(input.get('quantity'));
    assert.equal(input.get('method'),'updateStarsPrices');
    return Response.json({cur_price:htmlPrice(quantity===137?'2.05':(quantity*0.015).toFixed(2))});
  };
  try {
    assert.equal((await source.fragmentStarsRate()).starsPriceSource,'fragment');
    assert.deepEqual(await source.fragmentQuoteStars(50,{sellUsdUah:60}),{stars:50,uahAmount:47,available:true});
    assert.equal((await source.fragmentQuoteStars(500,{sellUsdUah:60})).uahAmount,452);
    // Use the source's actual price (2.05), not locally computed 137 * 0.015.
    assert.equal((await source.fragmentQuoteStars(137,{sellUsdUah:60})).uahAmount,125);
    assert.deepEqual(await source.fragmentQuoteUah(100,{sellUsdUah:60}),{stars:108,uahAmount:99.2,available:true});
    assert.equal((await source.fragmentQuoteUah(46.99,{sellUsdUah:60})).available,false);
    const before=calls.length;
    await source.fragmentQuoteStars(137,{sellUsdUah:60});
    assert.equal(calls.length,before);
    await assert.rejects(source.fragmentQuoteStars(49,{sellUsdUah:60}));
    await assert.rejects(source.fragmentQuoteStars('50.5',{sellUsdUah:60}));
    assert.equal(calls.length,before);
  } finally {globalThis.fetch=original;}
});

test('expired or malformed Fragment data never falls back to the old fixed price',async()=>{
  const source=await import('../cloudflare-worker/src/fragment-stars.js?outage');
  const original=globalThis.fetch,originalNow=Date.now;
  let time=originalNow();Date.now=()=>time;
  globalThis.fetch=async()=>new Response(`<input name="stars" value="50">${htmlPrice('0.75')}</label>api?hash=publichash`,{headers:{'Set-Cookie':'stel_ssid=anonymous'}});
  try {
    await source.fragmentStarsRate();
    time+=120001;
    globalThis.fetch=async()=>new Response('<html>Unavailable</html>',{status:503});
    await assert.rejects(source.fragmentStarsRate(),/Fragment/);
    globalThis.fetch=async()=>new Response('<html>Captcha</html>');
    await assert.rejects(source.fragmentStarsRate(),/Fragment/);
  } finally {globalThis.fetch=original;Date.now=originalNow;}
});
