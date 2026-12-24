// Presentation adapter: true only after an explicit confirmation.
window.createConfirmationDialog = function(dialog) {
  let settle = null;
  let previousFocus = null;
  function finish(confirmed) {
    if (!settle) return;
    const resolve = settle;
    settle = null;
    if (dialog.open) dialog.close();
    if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    previousFocus = null;
    resolve(confirmed);
  }
  dialog.querySelector('[data-confirm-accept]').addEventListener('click', () => finish(true));
  dialog.querySelector('[data-confirm-cancel]').addEventListener('click', () => finish(false));
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
  dialog.addEventListener('close', () => { if (!dialog.open) finish(false); });
  return function(message) {
    if (settle) return Promise.resolve(false);
    previousFocus = document.activeElement;
    dialog.querySelector('[data-confirm-message]').textContent = message;
    return new Promise((resolve, reject) => {
      settle = resolve;
      try {
        dialog.showModal();
        dialog.querySelector('[data-confirm-cancel]').focus({preventScroll:true});
      } catch (error) {
        settle = null;
        previousFocus = null;
        reject(error);
      }
    });
  };
};
