// Sample only the idle preview; never shorten an opening in progress.
(() => {
  let previous=0,frames=0,total=0,stopped=false;
  addEventListener('message',event=>{if(event.source===parent && event.origin===location.origin && event.data?.type==='gacha-open') stopped=true;});
  const sample=now=>{
    if(stopped || document.hidden) return;
    if(previous){total+=now-previous;frames++;}
    previous=now;
    if(frames===45){
      if(total/frames>55) parent.postMessage({type:'gacha-low-performance'},location.origin);
      return;
    }
    requestAnimationFrame(sample);
  };
  // Avoid classifying initial model/shader loading as steady rendering performance.
  setTimeout(()=>requestAnimationFrame(sample),1800);
})();
