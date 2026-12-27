(() => {
  // A native picker interrupted by an app lock can leave its input unusable.
  // Create a fresh input on each user gesture; keep the accepted File separately.
  window.createReceiptPicker = ({ onSelect, onError, document: doc = document }) => {
    let input = null;
    let file = null;
    function discardInput() {
      input?.remove();
      input = null;
    }
    return {
      get file() { return file; },
      clear() { discardInput(); file = null; },
      open() {
        discardInput();
        const current = doc.createElement('input');
        input = current;
        current.type = 'file';
        current.accept = 'image/*';
        current.tabIndex = -1;
        current.style.cssText = 'position:fixed;left:-10000px;width:1px;height:1px;opacity:0';
        current.setAttribute('aria-hidden', 'true');
        current.addEventListener('change', () => {
          if (input !== current) return;
          const selected = current.files?.[0];
          discardInput();
          // Cancellation must not remove a previously attached receipt.
          if (!selected) return;
          if (selected.size > 5 * 1024 * 1024 || !selected.type.startsWith('image/')) {
            onError('Выберите изображение до 5 МБ.');
            return;
          }
          file = selected;
          onSelect(selected);
        });
        current.addEventListener('cancel', () => { if (input === current) discardInput(); });
        doc.body.append(current);
        // Keep this synchronous: iOS requires the original user gesture.
        try { current.click(); }
        catch { discardInput(); onError('Не удалось открыть галерею. Нажмите «Прикрепить скриншот» ещё раз.'); }
      }
    };
  };
})();
