/**
 * @OnlyCurrentDoc
 */
// TinerEX: publish this bound script as a Web App that runs as the owner.
// In Project Settings > Script properties set TINEREX_SECRET to the server secret.
const HEADERS = ['Номер заявки','Telegram ID','Username','Имя','Товар','Сеть','Сумма UAH','Количество','Получатель','Статус','Чек прикреплён','Создана UTC','Обновлена UTC','Кешбэк Tinerex','Реферер ID'];

function reply_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function validSignature_(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof payload.signature !== 'string' || !Number.isSafeInteger(payload.issuedAt) || Math.abs(Date.now()-payload.issuedAt)>300000) return false;
  const signed = JSON.stringify({issuedAt:payload.issuedAt,rows:payload.rows}).replace(/[\u007f-\uffff]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4,'0'));
  const expected = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(signed,secret)).replace(/=+$/,'');
  let difference = payload.signature.length ^ expected.length;
  for (let i = 0; i < Math.max(payload.signature.length, expected.length); i++) difference |= (payload.signature.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  return difference === 0;
}

function safeCell_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  const text = String(value == null ? '' : value).slice(0, 500);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    if (typeof payload.signed === 'string') return handlePagesRequest_(payload);
    const secret = PropertiesService.getScriptProperties().getProperty('TINEREX_SECRET');
    if (!validSignature_(payload, secret)) return reply_({ok:false,error:'unauthorized'});
    if (!Array.isArray(payload.rows) || payload.rows.length > 2000) return reply_({ok:false,error:'invalid rows'});
    const rows = payload.rows.map(row => {
      if (!Array.isArray(row) || row.length !== HEADERS.length || !/^\d{6}$/.test(String(row[0])) || !/^\d{1,20}$/.test(String(row[1]))) throw new Error('invalid row');
      return row.map(safeCell_);
    });
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
      if (!sheet) throw new Error('sheet missing');
      if (sheet.getLastRow() === 0) sheet.getRange(1,1,1,HEADERS.length).setValues([HEADERS]);
      sheet.getRange('A:B').setNumberFormat('@');
      sheet.getRange('L:M').setNumberFormat('@');
      const last = sheet.getLastRow();
      const codes = last > 1 ? sheet.getRange(2,1,last-1,1).getDisplayValues().flat() : [];
      const byCode = new Map(codes.map((code,index) => [String(code),index+2]));
      let added = 0, updated = 0;
      for (const row of rows) {
        const code = String(row[0]);
        const position = byCode.get(code);
        if (position) {
          const previous = sheet.getRange(position,1,1,HEADERS.length).getValues()[0];
          const oldTime = String(previous[12] || '');
          const newTime = String(row[12] || '');
          const terminal = value => value === 'completed' || value === 'rejected';
          if (oldTime > newTime || (oldTime === newTime && terminal(previous[9]) && !terminal(row[9]))) continue;
          sheet.getRange(position,1,1,HEADERS.length).setValues([row]); updated++;
        }
        else { const next = sheet.getLastRow()+1; sheet.getRange(next,1,1,HEADERS.length).setValues([row]); byCode.set(code,next); added++; }
      }
      SpreadsheetApp.flush();
      return reply_({ok:true,added,updated});
    } finally { lock.releaseLock(); }
  } catch (error) {
    console.error(error);
    return reply_({ok:false,error:'sync failed'});
  }
}
