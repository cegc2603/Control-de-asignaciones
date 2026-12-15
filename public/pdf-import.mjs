import {pdfTextRows} from './document-tools.mjs';

export async function readPdf(buffer,{signal}={}){
 const pdfjs=await import('./vendor/pdf.min.mjs');
 if(signal?.aborted)throw Error('Lectura cancelada.');
 pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href;
 const task=pdfjs.getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useWasm:false,disableFontFace:true,useSystemFonts:true,stopAtErrors:true});
 let timedOut=false;const cancel=()=>{void task.destroy();};
 const timer=setTimeout(()=>{timedOut=true;cancel();},20000);
 signal?.addEventListener('abort',cancel,{once:true});
 try{
  const pdf=await task.promise;if(pdf.numPages>50)throw Error('El PDF excede 50 páginas. Selecciona solo la carátula.');
  const sheets=[];let characters=0;
  for(let page=1;page<=pdf.numPages;page++){
   if(signal?.aborted||timedOut)throw Error('Lectura cancelada.');
   const content=await (await pdf.getPage(page)).getTextContent();
   characters+=content.items.reduce((n,item)=>n+(item.str?.length||0),0);
   if(characters>1000000)throw Error('El PDF contiene demasiado texto. Selecciona solo la carátula.');
   sheets.push({sheet:'Página '+page,data:pdfTextRows(content.items)});
  }
  if(!characters)throw Error('Este PDF no tiene texto legible; parece escaneado. Usa el Excel original o un PDF con texto seleccionable.');
  return sheets;
 }catch(error){
  if(timedOut)throw Error('El PDF tardó demasiado. Selecciona solo las páginas de la carátula.');
  if(error.name==='PasswordException')throw Error('Selecciona una copia del PDF sin contraseña.');
  if(error.name==='InvalidPDFException')throw Error('No se pudo leer este PDF. Comprueba que el archivo esté completo.');
  throw error;
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);await task.destroy();}
}
