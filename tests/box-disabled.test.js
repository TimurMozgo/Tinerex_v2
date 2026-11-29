import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

test('disabled box cannot be opened through the API', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tinerex-box-test-'));
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve('.'), windowsHide: true, stdio: 'ignore',
    env: {
      ...process.env,
      PORT: String(port), DB_PATH: path.join(directory, 'test.sqlite'),
      BOT_TOKEN: '123456:previewtoken', BOT_USERNAME: 'TinerEXBot', ADMIN_CHAT_ID: '6088315974',
      MY_BANK_CARD: '0000 0000 0000 0000', LOCAL_PREVIEW: '1', BOX_ENABLED: '0',
      SUPPORT_BOT_TOKEN: '', GOOGLE_SHEET_ID: '', GOOGLE_SHEET_WEBHOOK_URL: '', GOOGLE_SHEET_WEBHOOK_SECRET: ''
    }
  });
  try {
    let landing;
    for (let attempt = 0; attempt < 40; attempt++) {
      try { landing = await fetch(`http://localhost:${port}/`, { redirect: 'manual' }); break; }
      catch { if (child.exitCode !== null) throw new Error('Preview server exited'); await delay(150); }
    }
    assert.equal(landing?.status, 302);
    const initData = new URL(landing.headers.get('location'), `http://localhost:${port}`).searchParams.get('dev_init_data');
    assert.ok(initData);
    const headers = { 'X-Telegram-Init-Data': initData };
    const bootstrap = await fetch(`http://localhost:${port}/api/bootstrap`, { headers }).then(response => response.json());
    assert.equal(bootstrap.boxEnabled, false);
    const response = await fetch(`http://localhost:${port}/api/cases/open`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID(), boxId: 'daily' })
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'Бокс временно недоступен.');
  } finally {
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith('tinerex-box-test-')) throw new Error('Unsafe test cleanup path');
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
