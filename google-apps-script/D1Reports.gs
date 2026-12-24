/** Install alongside TinerexInstall.gs only during the separately approved cutover. */
function d1Report_(payload) {
  const properties=PropertiesService.getScriptProperties();
  if(properties.getProperty('D1_CUTOVER_FROZEN')!=='1'||payload.snapshotId!==properties.getProperty('D1_SNAPSHOT_ID'))throw new Error('D1 report destination not enabled');
  if(!Array.isArray(payload.items)||payload.items.length>40)throw new Error('Invalid report batch');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {
    const book=SpreadsheetApp.getActiveSpreadsheet(),ids=[];
    for(const item of payload.items) {
      if(!Number.isSafeInteger(item.id)||!Number.isSafeInteger(item.revision)||item.revision<0||!Number.isSafeInteger(item.position)||item.position<1||!/^TinerEX [^\[\]*?:/\\]{1,70}$/.test(item.collection)||!(item.data===null||Array.isArray(item.data)))throw new Error('Invalid report item');
      const name='D1 '+item.collection;
      const sheet=book.getSheetByName(name)||book.insertSheet(name),position=item.position+1;
      if(sheet.getMaxRows()<position)sheet.insertRowsAfter(sheet.getMaxRows(),position-sheet.getMaxRows());
      const oldRevision=sheet.getRange(position,1).getValue();
      if(oldRevision!==''&&Number(oldRevision)>=item.revision){ids.push(item.id);continue;}
      const width=Math.max(2,sheet.getLastColumn(),(item.data?.length||0)+1);
      if(sheet.getMaxColumns()<width)sheet.insertColumnsAfter(sheet.getMaxColumns(),width-sheet.getMaxColumns());
      const values=Array(width).fill('');values[0]=item.revision;
      if(item.data)item.data.forEach((value,i)=>{const text=String(value??'');values[i+1]=typeof value==='number'?value:(/^[=+\-@]/.test(text)?"'"+text:text);});
      sheet.getRange(position,1,1,width).setNumberFormat('@').setValues([values]);
      sheet.getRange(1,1,1,2).setValues([['Ревизия D1','Отчёт из D1 — не редактировать для изменения баланса']]);
      sheet.setFrozenRows(2);ids.push(item.id);
    }
    SpreadsheetApp.flush();return {snapshotId:payload.snapshotId,ids};
  } finally {lock.releaseLock();}
}

// Manual operator action only: first freeze ALL old writers and drain in-flight requests.
// Writes a chunked export into this workbook only (no extra Drive permission).
function freezeD1Writes() {
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {PropertiesService.getScriptProperties().setProperty('D1_CUTOVER_FROZEN','1');console.log('Legacy writes frozen. Drain in-flight requests before export.');}
  finally {lock.releaseLock();}
}
function exportD1Snapshot() {
  const properties=PropertiesService.getScriptProperties();
  if(properties.getProperty('D1_CUTOVER_FROZEN')!=='1')throw new Error('Freeze legacy writers first');
  const lock=LockService.getScriptLock();lock.waitLock(20000);
  try {
    const snapshotId=Utilities.getUuid();
    const collections=SpreadsheetApp.getActiveSpreadsheet().getSheets().filter(sheet=>sheet.getName().indexOf('TinerEX ')===0).map(sheet=>({name:sheet.getName(),hidden:sheet.isSheetHidden(),rows:sheet.getLastRow()?sheet.getRange(1,1,sheet.getLastRow(),sheet.getLastColumn()).getValues():[]}));
    const snapshot={format:'tinerex-d1-v1',snapshotId,exportedAt:new Date().toISOString(),collections};
    snapshot.integrity={algorithm:'SHA-256',collectionsSHA256:Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(collections),Utilities.Charset.UTF_8).map(value=>((value+256)%256).toString(16).padStart(2,'0')).join('')};
    const encoded=Utilities.base64EncodeWebSafe(JSON.stringify(snapshot),Utilities.Charset.UTF_8);
    const rows=[['TINEREX_D1_EXPORT',snapshotId,snapshot.integrity.collectionsSHA256]];
    for(let offset=0;offset<encoded.length;offset+=30000)rows.push([String(rows.length),'chunk:'+encoded.slice(offset,offset+30000),'']);
    const book=SpreadsheetApp.getActiveSpreadsheet(),sheet=book.insertSheet('D1 Экспорт '+snapshotId.slice(0,8));
    if(rows.length>sheet.getMaxRows())sheet.insertRowsAfter(sheet.getMaxRows(),rows.length-sheet.getMaxRows());
    sheet.getRange(1,1,rows.length,3).setNumberFormat('@').setValues(rows);SpreadsheetApp.flush();
    properties.setProperty('D1_SNAPSHOT_ID',snapshotId);
    console.log('Snapshot '+snapshotId+'; collections '+collections.length+'; export tab '+sheet.getName()+'; gid '+sheet.getSheetId());return snapshotId;
  } finally {lock.releaseLock();}
}
