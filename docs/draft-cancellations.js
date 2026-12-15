// Persist cancellation intent before sending it, so slow responses never block the UI.
(function (root) {
  root.createDraftCancellationQueue = function ({ storage, send, onFailure = () => {} }) {
    const queues = new Map(), running = new Map(), acknowledged = new Set();
    function queue(userId) {
      const key = String(userId);
      if (!queues.has(key)) {
        let saved = [];
        try { saved = JSON.parse(storage.getItem('tinerex-draft-cancellations:' + key) || '[]'); } catch {}
        queues.set(key, new Set(Array.isArray(saved) ? saved.filter(code => /^\d{6}$/.test(code)).slice(-100) : []));
      }
      return queues.get(key);
    }
    function save(userId) {
      try { storage.setItem('tinerex-draft-cancellations:' + userId, JSON.stringify([...queue(userId)])); } catch {}
    }
    return {
      has(userId, code) { return queue(userId).has(String(code)) || acknowledged.has(userId+':'+code); },
      add(userId, code) { queue(userId).add(String(code)); save(userId); },
      flush(userId) {
        userId = String(userId);
        if (running.has(userId)) return running.get(userId);
        const task = Promise.resolve().then(async () => {
          for (const code of queue(userId)) {
            try { await send(code); acknowledged.add(userId+':'+code); }
            catch (error) {
              if (!error.status || error.status >= 500 || error.status === 429) return;
              onFailure(code, error);
            }
            queue(userId).delete(code); save(userId);
          }
        }).finally(() => running.delete(userId));
        running.set(userId, task);
        return task;
      }
    };
  };
})(typeof window === 'undefined' ? globalThis : window);
