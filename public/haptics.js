(() => {
  let lastTap=-Infinity;
  function feedback(kind='tap') {
    const now=performance.now();
    if(kind==='tap' && now-lastTap<70)return;
    lastTap=now;
    try {
      const app=window.Telegram?.WebApp;
      if(app?.HapticFeedback && (!app.isVersionAtLeast || app.isVersionAtLeast('6.1'))) {
        if(kind==='selection')app.HapticFeedback.selectionChanged();
        else if(kind==='success'||kind==='error')app.HapticFeedback.notificationOccurred(kind);
        else app.HapticFeedback.impactOccurred('light');
      } else if(navigator.userActivation?.hasBeenActive) {
        navigator.vibrate?.(kind==='error'?[25,40,25]:kind==='success'?[12,30,18]:10);
      }
    } catch { /* Unsupported clients must keep all controls working. */ }
  }
  window.tinerHaptic=feedback;
  document.addEventListener('click',event=>{
    if(!event.isTrusted)return;
    const control=event.target.closest?.('button,[role="button"],a[href],summary');
    if(control&&!control.matches(':disabled,[aria-disabled="true"]'))feedback('tap');
  },true);
  document.addEventListener('change',event=>{
    if(event.isTrusted&&event.target.matches('select,input[type="checkbox"],input[type="radio"]'))feedback('selection');
  },true);
})();
