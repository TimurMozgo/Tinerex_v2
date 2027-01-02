// Ручная выдача или списание REX администратором.
// Баланс хранится в D1 (коллекция «TinerEX Пользователи», столбец F «Баланс Tinerex», REX с одним знаком после запятой).
// Правка Google-таблицы в базу не попадает: таблица — копия для отчётов. Эта функция меняет баланс в самой базе
// той же транзакцией, что и остальные операции, и оставляет запись в журнале событий.
const USERS='TinerEX Пользователи',EVENTS='TinerEX События',BALANCE_COLUMN=6;
const safeCell=value=>{const text=String(value==null?'':value).slice(0,500);return /^[=+\-@]/.test(text)?"'"+text:text;};

export function parseRexAmount(value) {
  const text=String(value??'').trim().replace(',','.');
  if(!/^[+-]?\d{1,7}(?:\.\d)?$/.test(text))throw new Error('Введите количество REX числом, максимум один знак после запятой.');
  const amount=Number(text);
  if(!(amount!==0))throw new Error('Количество REX не может быть нулём.');
  if(Math.abs(amount)>1000000)throw new Error('За один раз — не больше 1 000 000 REX.');
  return amount;
}

export function adjustRex(book,{adminId,user,amount,note}) {
  const sheet=book.getSheetByName(USERS);
  if(!sheet)throw new Error('Таблица пользователей не найдена.');
  const query=String(user??'').trim().replace(/^@/,'').toLowerCase();
  if(!query)throw new Error('Укажите Telegram ID или @username.');
  const last=sheet.getLastRow();
  const rows=last>1?sheet.getRange(2,1,last-1,BALANCE_COLUMN).getValues():[];
  const found=rows.map((row,index)=>({row,index})).filter(({row})=>String(row[0])===query||(!/^\d+$/.test(query)&&String(row[1]||'').toLowerCase()===query));
  if(!found.length)throw new Error('Пользователь не найден. Он должен хотя бы раз открыть приложение.');
  if(found.length>1)throw new Error('Найдено несколько пользователей — укажите Telegram ID.');
  const {row,index}=found[0];
  const before=Number(row[5])||0,after=Math.round((before+amount)*10)/10;
  if(after<0)throw new Error(`Нельзя списать больше, чем записано в балансе (${before} REX).`);
  sheet.getRange(index+2,BALANCE_COLUMN).setValue(after);
  let events=book.getSheetByName(EVENTS);
  if(!events){events=book.insertSheet(EVENTS);events.appendRow(['Время UTC','Код','Действие','Telegram ID','Описание']);}
  events.appendRow([new Date().toISOString(),'',amount>0?'rex_grant':'rex_deduct',String(adminId),safeCell(`${String(row[0])} ${amount>0?'+':''}${amount} REX: ${String(note||'без комментария').slice(0,120)}`)]);
  return {userId:String(row[0]),username:String(row[1]||''),firstName:String(row[2]||''),before,after,amount};
}
