export const states=['Aguascalientes','Baja California','Baja California Sur','Campeche','Chiapas','Chihuahua','Ciudad de México','Coahuila','Colima','Durango','Estado de México','Guanajuato','Guerrero','Hidalgo','Jalisco','Michoacán','Morelos','Nayarit','Nuevo León','Oaxaca','Puebla','Querétaro','Quintana Roo','San Luis Potosí','Sinaloa','Sonora','Tabasco','Tamaulipas','Tlaxcala','Veracruz','Yucatán','Zacatecas'];
export const initialStates=['Baja California','Baja California Sur','Chihuahua','Sonora','Nuevo León'];
const plain=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase().replace(/\s+/g,' ');
export function stateName(value){const n=plain(value),alias={TIJUANA:'Baja California',MEXICALI:'Baja California',ENSENADA:'Baja California',BC:'Baja California',BCS:'Baja California Sur',MONTERREY:'Nuevo León'};return alias[n]||states.find(s=>plain(s)===n)||String(value||'').trim();}
export function vatAmounts(net){const cents=Math.round(Number(net)*100);if(!Number.isSafeInteger(cents)||cents<0||cents>1e14)return null;const tax=Math.round(cents*16/100);return {net:cents/100,vat:tax/100,total:(cents+tax)/100};}
export function netFromGross(gross){return Math.round(Number(gross)*100/1.16)/100;}
export function safeDocumentUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!u.hostname.endsWith('.localhost')?u.href:null;}catch{return null;}}
export const documentTypes=['Carátula','Plan de obra','Acta de inicio','Acta de entrega','Certificación','Cotización','Factura','Reporte fotográfico','Carpeta de obra','Otro'];
export function validateCaratulaFile(buffer,format){
 const bytes=new Uint8Array(buffer),text=new TextDecoder().decode(bytes.slice(0,8));
 if(format==='xlsx')return validateWorkbookZip(buffer);
 if(format==='pdf'&&text.startsWith('%PDF-'))return true;
 if(format==='xls'&&((bytes.length>=8&&[208,207,17,224,161,177,26,225].every((v,i)=>bytes[i]===v))||(bytes.length>=4&&[9,521,1033,2057].includes(new DataView(buffer).getUint16(0,true)))))return true;
 throw Error('El contenido no corresponde al formato del archivo. Selecciona un .xls, .xlsx o .pdf válido.');
}
// Group positioned PDF text by line, then expose monetary values as cells so the
// same candidate review and VAT confirmation are used for Excel and PDF.
export function pdfTextRows(items){
 const lines=[];
 for(const item of items){if(typeof item.str!=='string'||!item.str.trim()||!item.transform)continue;const y=item.transform[5];let line=lines.find(l=>Math.abs(l.y-y)<2);if(!line){line={y,items:[]};lines.push(line);}line.items.push(item);}
 return lines.sort((a,b)=>b.y-a.y).map(line=>{
  const text=line.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(i=>i.str).join(' ').replace(/\s+/g,' ').trim();
  const cells=[],money=/(?:\b(?:MXN|USD)\s*|\$\s*)\d[\d,]*(?:\.\d{1,2})?|\b\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\b\d+\.\d{2}\b/g;let start=0;
  for(const match of text.matchAll(money)){const amount=parseMoney(match[0]);if(amount===null)continue;cells.push(text.slice(start,match.index).trim(),amount);start=match.index+match[0].length;}
  if(cells.length){if(text.slice(start).trim())cells.push(text.slice(start).trim());return cells;}
  const last=/^(.*?\D)\s+(\d+)\s*$/.exec(text);return last?[last[1],Number(last[2])]:[text];
 });
}
export function parseMoney(value){if(typeof value==='number')return Number.isFinite(value)&&value>=0&&value<=1e12?Math.round(value*100)/100:null;if(typeof value!=='string')return null;const cleaned=value.trim().replace(/^(?:MXN|USD|\$)\s*/i,'').replace(/\s*(?:MXN|USD)$/i,'');if(!/^\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$|^\d+(?:\.\d{1,2})?$/.test(cleaned))return null;return parseMoney(Number(cleaned.replaceAll(',','')));}
export function saleCandidates(sheets){const result=[];for(const sheet of sheets){const rows=sheet.data;if(rows.length>10000||rows.some(r=>r.length>200))throw Error('La carátula excede 10,000 filas o 200 columnas.');rows.forEach((row,r)=>row.forEach((value,c)=>{if(typeof value!=='string')return;const label=plain(value);if(!/(SUBTOTAL|SUB TOTAL|VENTA|IMPORTE|MONTO|TOTAL)/.test(label)||/\b(IVA|IMPUESTO|RETENCION|DESCUENTO)\b/.test(label)&&!/(SIN IVA|CON IVA|IVA INCLUIDO)/.test(label))return;const basis=/(SUBTOTAL|SUB TOTAL|SIN IVA|ANTES DE IVA)/.test(label)?'net':/(CON IVA|IVA INCLUIDO|TOTAL GENERAL)/.test(label)?'gross':'unknown';for(let j=c+1;j<Math.min(row.length,c+7);j++){const amount=parseMoney(row[j]);if(amount===null)continue;let col=j+1,ref='';while(col){col--;ref=String.fromCharCode(65+col%26)+ref;col=Math.floor(col/26);}result.push({sheet:sheet.sheet,cell:ref+(r+1),label:value,amount,basis});break;}}));}return result.slice(0,200);}
// Reject encrypted or excessively expanded ZIPs before sending the workbook to a worker.
export function validateWorkbookZip(buffer){const v=new DataView(buffer);let end=-1;for(let i=v.byteLength-22;i>=Math.max(0,v.byteLength-65557);i--)if(v.getUint32(i,true)===0x06054b50){end=i;break;}if(end<0)throw Error('El archivo no es un Excel .xlsx válido.');const count=v.getUint16(end+10,true),offset=v.getUint32(end+16,true);if(count>2000||count===65535)throw Error('El Excel contiene demasiados archivos internos.');let p=offset,total=0;for(let i=0;i<count;i++){if(p+46>v.byteLength||v.getUint32(p,true)!==0x02014b50)throw Error('Excel dañado.');if(v.getUint16(p+8,true)&1)throw Error('Guarda una copia de Excel sin contraseña.');total+=v.getUint32(p+24,true);if(total>30*1024*1024)throw Error('El contenido expandido de Excel supera 30 MB.');p+=46+v.getUint16(p+28,true)+v.getUint16(p+30,true)+v.getUint16(p+32,true);}return true;}
