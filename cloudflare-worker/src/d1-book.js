// Transaction-local compatibility adapter. All writes remain in memory until a D1 batch commits.
export class MissingCollection extends Error { constructor(name){super(name);this.collection=name;} }
const copy=value=>JSON.parse(JSON.stringify(value));
export function createBook(catalog,loaded) {
  const sheets=new Map(),original=new Map();
  function make(name,rows,hidden=false) {
    rows=rows.map(row=>copy(row));original.set(name,rows.map(row=>copy(row)));
    const dirty=new Set();
    const sheet={rows,hidden,dirty,
      getLastRow:()=>rows.length,getMaxRows:()=>Math.max(1000,rows.length),setFrozenRows(){},
      isSheetHidden(){return this.hidden;},hideSheet(){this.hidden=true;},
      deleteRow(number){if(number<1||number>rows.length)throw new Error('Invalid row');for(let i=number-1;i<rows.length;i++)dirty.add(i);rows.splice(number-1,1);},
      appendRow(row){dirty.add(rows.length);rows.push(copy(row));},
      getRange(start,column,height=1,width=1){
        if(![start,column,height,width].every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('Invalid range');
        return {
          setNumberFormat(){return this;},
          getValues(){return Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>rows[start-1+i]?.[column-1+j]??''));},
          getDisplayValues(){return this.getValues().map(row=>row.map(String));},
          setValues(values){
            if(values.length!==height||values.some(row=>row.length!==width))throw new Error('Invalid range values');
            values.forEach((row,i)=>{while(rows.length<start+i)rows.push([]);dirty.add(start-1+i);row.forEach((value,j)=>{const target=rows[start-1+i];if(!target)throw new Error('Unloaded audit row');while(target.length<column+j)target.push('');target[column-1+j]=value??'';});});return this;
          },
          setValue(value){return this.setValues([[value]]);}
        };
      }
    };sheets.set(name,sheet);return sheet;
  }
  const book={
    getSheetByName(name){
      if(sheets.has(name))return sheets.get(name);
      if(!catalog.has(name))return null;
      if(!loaded.has(name))throw new MissingCollection(name);
      return make(name,loaded.get(name),Boolean(catalog.get(name).hidden));
    },
    insertSheet(name){if(catalog.has(name)||sheets.has(name))throw new Error('Duplicate collection');return make(name,[]);}
  };
  return {book,sheets,changes(){
    const collections=[],records=[];
    for(const [name,sheet] of sheets) {
      const before=original.get(name),old=catalog.get(name);
      if(!old||old.row_count!==sheet.rows.length||Boolean(old.hidden)!==sheet.hidden)collections.push({name,row_count:sheet.rows.length,hidden:Number(sheet.hidden)});
      for(const i of sheet.dirty) {
        const previous=JSON.stringify(before[i]??null),data=JSON.stringify(sheet.rows[i]??null);
        if(previous!==data)records.push({collection:name,position:i+1,data});
      }
    }
    return {collections,records};
  }};
}
