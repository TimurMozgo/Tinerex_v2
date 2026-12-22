import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';

const app=fs.readFileSync('public/app.js','utf8');
test('checkout shows purchased quantity for UAH input and payable UAH for asset input',()=>{
  const elements=new Map();
  const $=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',classList:{toggle(){}},setAttribute(){},closest(){return this;}});return elements.get(id);};
  const context={$,state:{rates:{sellUsdUah:40,starsUsdtPerStar:.015,starsFeeUah:3,prices:{GRAM:{usd_price:1}}}},asset:'GRAM',quoteMode:'uah',starsQuoteMode:'uah',starsExactQuote:null,starsQuoteKey:()=>'',starsQuoteTimer:null,cachedRatesPending:false,parseUah:v=>Number(v.replace(',','.')),parseCoins:v=>Number(v.replace(',' ,'.')),fmt:n=>Number(n).toFixed(2),fmtRate:String,fmtCrypto:String,clearTimeout(){},setTimeout(){}};
  vm.createContext(context);vm.runInContext(app.slice(app.indexOf('function calculateQuote('),app.indexOf('function showTab(')),context);
  $('amount').value='100';context.updateQuote();assert.equal($('receive-label').textContent,'Вы получите');assert.equal($('receive').textContent,'2.5 GRAM');assert.equal(context.currentCryptoDraft().cryptoAmount,2.5);
  context.setQuoteMode('coin');assert.equal($('receive-label').textContent,'К оплате');assert.equal($('receive').textContent,'100.00 ₴');$('amount').value='3';context.updateQuote();assert.equal($('receive').textContent,'120.00 ₴');
  $('stars-uah-input').value='63';context.updateStarsQuote();assert.equal($('stars-estimate-label').textContent,'Вы получите');assert.equal($('stars-result').textContent,'100 Stars');assert.equal(context.currentStarsDraft().stars,100);assert.equal($('stars-note').textContent,'');
  context.setStarsQuoteMode('stars');assert.equal($('stars-estimate-label').textContent,'К оплате');assert.equal($('stars-result').textContent,'63.00 ₴');$('stars-uah-input').value='200';context.updateStarsQuote();assert.equal($('stars-result').textContent,'123.00 ₴');
  context.starsExactQuote={key:'',until:Date.now()+10000,value:{available:true,stars:200,uahAmount:124.25}};context.updateStarsQuote();assert.equal($('stars-result').textContent,'124.25 ₴');assert.equal($('stars-note').textContent,'');context.starsQuoteMode='uah';context.updateStarsQuote();assert.equal($('stars-result').textContent,'200 Stars');
});
function queueFactory() {
  const context={}; vm.createContext(context);
  vm.runInContext(fs.readFileSync('public/draft-cancellations.js','utf8'),context);
  return context.createDraftCancellationQueue;
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const memory=()=>{const data=new Map();return {getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};};

test('cancellation intent survives reload and a network failure, with one request in flight',async()=>{
  const storage=memory(),pending=deferred();let calls=0;
  const create=queueFactory();
  const queue=create({storage,send:()=>{calls++;return pending.promise;}});
  queue.add('1','123456');
  assert.equal(queue.has('1','123456'),true);
  const flush=queue.flush('1');assert.equal(queue.flush('1'),flush);
  await Promise.resolve();assert.equal(calls,1);
  pending.reject(new TypeError('offline'));await flush;
  let retried=0;
  const restored=create({storage,send:async()=>{retried++;}});
  assert.equal(restored.has('1','123456'),true);
  assert.equal(restored.has('2','123456'),false);
  await restored.flush('1');assert.equal(retried,1);
  assert.equal(restored.has('1','123456'),true); // Hide stale responses already in flight.
  assert.equal(create({storage,send:async()=>{}}).has('1','123456'),false);
});

test('cancel click closes the prompt before the server has replied',()=>{
  const handlers={},elements=new Map(),pending=deferred();let closed=false,queued=false;
  const $=id=>{if(!elements.has(id))elements.set(id,{addEventListener:(name,fn)=>handlers[name]=fn});return elements.get(id);};
  const context={$,resumeOrder:{id:'123456'},state:{user:{tg_id:'1'},orders:[{id:'123456'}]},
    draftCancellations:{add(){queued=true;},flush(){return pending.promise;}},
    renderHistory(){},closeResumeOrder(){closed=true;},showNextReward(){}};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf("$('resume-cancel').addEventListener"),app.indexOf('function renderOrderStatus')),context);
  handlers.click();
  assert.equal(closed,true);assert.equal(queued,true);assert.equal(context.state.orders.length,0);
});

function openingHarness() {
  const handlers={},elements=new Map(),timers=new Map(),request=deferred();let clock=0,timerId=0,animations=0;
  function $(id){
    if(!elements.has(id)){
      const classes=new Set(['hidden']);
      elements.set(id,{disabled:false,dataset:{},classList:{add:(...items)=>items.forEach(item=>classes.add(item)),remove:(...items)=>items.forEach(item=>classes.delete(item)),contains:item=>classes.has(item)},addEventListener:(event,fn)=>handlers[id+':'+event]=fn});
    }
    return elements.get(id);
  }
  const context={$,crypto,performance:{now:()=>clock},caseMutationVersion:0,boxRequestPending:false,boxActiveId:null,boxClickedAt:0,boxAnimationFinished:false,boxOpening:null,
    selectedBoxId:'daily',boxSceneReady:false,boxSceneFailed:false,boxSceneStarted:false,lowPowerMode:true,boxLoadTimer:null,boxRevealTimer:null,
    caseAudio:{unlock(){}},state:{},closeCaseSheet(){},showOverlay:el=>el.classList.remove('hidden'),
    playBoxFallback(){animations++;},startBoxSceneIfReady(){animations++;},api:()=>request.promise,
    renderCase(){},prizeAmount:String,setBoxRevealPrize(){},closeBox(){context.boxOpening=null;context.boxRequestPending=false;},notice(){},refreshCase:async()=>{},
    setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,at:clock+ms});return timerId;},clearTimeout:id=>timers.delete(id)};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf("$('open-box').addEventListener"),app.indexOf("$('box-frame').addEventListener")),context);
  vm.runInContext(app.slice(app.indexOf('function showBoxPrize()'),app.indexOf('function playBoxFallback()')),context);
  function advance(now){clock=now;for(const [id,timer]of [...timers])if(timer.at<=clock){timers.delete(id);timer.fn();}}
  return {context,$,request,advance,click:()=>handlers['open-box:click'](),animations:()=>animations};
}
const result={opening:{box_id:'daily',prize_asset:'NIKO',prize_amount:'5'},status:{}};
test('box animation starts before the response and keeps the original prize reveal timing',async()=>{
  const h=openingHarness(),finished=h.click();
  assert.equal(h.animations(),1);assert.equal(h.$('box-player').classList.contains('hidden'),false);
  h.advance(100);h.request.resolve(result);await finished;
  h.advance(5899);assert.equal(h.$('box-reveal').classList.contains('hidden'),true);
  h.advance(5900);h.context.finishBoxAnimation();
  assert.equal(h.$('box-reveal').classList.contains('hidden'),false);
  h.advance(7299);assert.equal(h.$('box-result').classList.contains('hidden'),true);
  h.advance(7300);assert.equal(h.$('box-result').classList.contains('hidden'),false);
});
test('full opening waits for the scene instead of immediately replacing it with fallback',async()=>{
  const h=openingHarness();h.context.lowPowerMode=false;const finished=h.click();
  assert.equal(h.animations(),0);
  h.advance(2999);assert.equal(h.animations(),0);
  h.advance(3000);assert.equal(h.animations(),1);
  h.request.resolve(result);await finished;
});
test('slow box response never fabricates a prize or restarts the animation',async()=>{
  const h=openingHarness(),finished=h.click();
  h.advance(5900);h.context.finishBoxAnimation();
  assert.equal(h.$('box-result').classList.contains('hidden'),true);
  h.advance(11000);h.request.resolve(result);await finished;h.advance(12400);
  assert.equal(h.animations(),1);assert.equal(h.$('box-result').classList.contains('hidden'),false);
});

test('gift prize keeps the opening animation and reveals only the earned gift',async()=>{
  const h=openingHarness(),finished=h.click();
  h.request.resolve({opening:{box_id:'daily',prize_asset:'GIFT',prize_amount:'1',gift_id:'heart',gift_name:'Сердце',status:'gift_pending'},status:{}});
  await finished;
  assert.equal(h.$('box-prize').textContent,'Ваш подарок — Сердце!');
  assert.match(h.$('box-prize-description').textContent,/инвентаре/);
  assert.equal(h.$('box-account').textContent,'В инвентарь');
  assert.equal(h.$('box-reveal').classList.contains('hidden'),true);
  h.advance(5900);h.context.finishBoxAnimation();
  assert.equal(h.$('box-reveal').classList.contains('hidden'),false);
  assert.equal(h.animations(),1);
});

test('every case immediately renders GRAM and all eleven gift images',()=>{
  const elements=new Map();
  const make=tag=>({tag,children:[],classList:{add(){},remove(){}},append(...nodes){this.children.push(...nodes)},replaceChildren(){this.children=[];}});
  const $=id=>{if(!elements.has(id))elements.set(id,make('div'));return elements.get(id);};
  const context={$,document:{createElement:make},selectedBoxId:'daily',casePrizePools:Object.fromEntries(['daily','spark','pulse','legend','crown'].map(id=>[id,[{asset:'GRAM'}]])),prizeAssets:['GRAM'],prizeIcons:{GRAM:'gram.png'}};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf('const upcomingGifts ='),app.indexOf('const prizeAmount =')),context);
  vm.runInContext(app.slice(app.indexOf('function renderCasePrizes()'),app.indexOf('function renderInventory(')),context);
  for(const [id,count] of [['daily',12],['spark',12],['pulse',12],['legend',12],['crown',12]]) {
    context.selectedBoxId=id;context.renderCasePrizes();
    const cards=$('case-prizes-list').children;
    assert.equal(cards.length,count,id);
    assert.equal(cards[0].children[1].textContent,'GRAM');
    for(const card of cards.slice(1))assert.ok(fs.existsSync('public/'+card.children[0].src.replace('./','')),card.children[0].src);
  }
});

test('crypto and Stars rates arrive independently without overwriting other asset prices',async()=>{
  let cryptoDone,starsDone;
  const context={state:{rates:{prices:{}}},pagesMode:true,Date,Promise,
    cachedRatesPending:true,localStorage:{setItem(){}},updateQuote(){},updateStarsQuote(){},
    api:path=>new Promise(resolve=>{if(path==='/crypto/rates')cryptoDone=resolve;else if(path==='/stars/rates')starsDone=resolve;else throw new Error(path);})};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf('let ratesRefreshPromise ='),app.indexOf('function renderAvailability(')),context);
  const pending=context.refreshRates();
  cryptoDone({sellUsdUah:60,prices:{GRAM:{usd_price:1.06},USDT:{usd_price:1}}});
  await new Promise(setImmediate);
  assert.equal(context.state.rates.prices.GRAM.usd_price,1.06);
  starsDone({sellUsdUah:60,starsUsdtPerStar:.015,starsPriceSource:'Fragment',prices:{USDT:{usd_price:1}}});
  await pending;
  assert.equal(context.state.rates.prices.GRAM.usd_price,1.06);
  assert.equal(context.state.rates.starsUsdtPerStar,.015);
});

test('recipient preview never keeps a previous user photo after editing the username',()=>{
  const elements=new Map(),timers=new Map(),images=[];let timerId=0;
  const $=id=>{if(!elements.has(id))elements.set(id,{value:'',hidden:false,classList:{add(){},remove(){}},addEventListener(){},removeAttribute(){this.src='';}});return elements.get(id);};
  const context={$,document:{activeElement:$('stars-recipient')},Image:class{constructor(){images.push(this);}},setTimeout:fn=>{timers.set(++timerId,fn);return timerId;},clearTimeout:id=>timers.delete(id)};
  vm.createContext(context);vm.runInContext(app.slice(app.indexOf('let recipientPreviewTimer,'),app.indexOf("$('confirm-order').addEventListener")),context);
  $('stars-recipient').value='first_user';context.updateRecipientPreview();[...timers.values()][0]();timers.clear();
  const first=images[0];assert.match(first.src,/\/first_user\.jpg$/);
  $('stars-recipient').value='second_user';context.updateRecipientPreview();
  assert.equal($('stars-recipient-photo').hidden,true);first.onload();assert.equal($('stars-recipient-photo').hidden,true);
  [...timers.values()][0]();images[1].onload();assert.equal($('stars-recipient-photo').hidden,false);
  assert.match($('stars-recipient-photo').src,/\/second_user\.jpg$/);assert.equal($('stars-recipient-name').textContent,'@second_user');
  $('stars-recipient').value='x';context.updateRecipientPreview();assert.equal($('stars-recipient-photo').hidden,true);assert.equal($('stars-recipient-photo').src,'');
});

test('a stale case refresh cannot resurrect a gift after a newer inventory choice',async()=>{
  const pending=deferred();let rendered=0;
  const context={state:{case:{inventory:[]}},api:()=>pending.promise,renderCase:()=>rendered++};
  vm.createContext(context);vm.runInContext(app.slice(app.indexOf('let caseRefreshPromise ='),app.indexOf('function renderCasePrizes()')),context);
  const flight=context.refreshCase();vm.runInContext('caseMutationVersion++',context);
  pending.resolve({inventory:[{id:'already-sold'}]});await flight;
  assert.equal(rendered,0);assert.equal(context.state.case.inventory.length,0);
});

