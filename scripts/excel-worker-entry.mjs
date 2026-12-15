import readXlsxFile from 'read-excel-file/universal';
import {read,utils} from 'xlsx';
self.onmessage=async event=>{
 try{
  const {buffer,format}=event.data?.buffer instanceof ArrayBuffer?event.data:{buffer:event.data,format:'xlsx'};
  let sheets;
  if(format==='xls'){
   const book=read(buffer,{type:'array',dense:true,cellFormula:false,cellHTML:false,cellStyles:false,sheetRows:10001});
   if(book.SheetNames.length>100)throw Error('El Excel excede 100 hojas.');
   sheets=book.SheetNames.map(sheet=>{
    const ws=book.Sheets[sheet],range=utils.decode_range(ws['!fullref']||ws['!ref']||'A1');
    if(range.e.r>=10000||range.e.c>=200)throw Error('La carátula excede 10,000 filas o 200 columnas.');
    return {sheet,data:utils.sheet_to_json(ws,{header:1,raw:true,defval:null,blankrows:true})};
   });
  }else sheets=await readXlsxFile(buffer);
  self.postMessage({sheets});
 }catch(error){self.postMessage({error:/excede/.test(error.message)?error.message:'No se pudo leer el Excel. Usa un .xls o .xlsx sin contraseña y con las fórmulas recalculadas.'});}
};
