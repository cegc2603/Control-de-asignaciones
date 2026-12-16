function validDocumentUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&!u.hostname.endsWith('.localhost');}catch{return false;}}
export const clone = value => JSON.parse(JSON.stringify(value));
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
export const stable = value => JSON.stringify(value, function(_key,v){return plain(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v;});
export const equal = (a,b) => stable(a) === stable(b);
export const recordId = (kind,row) => String(kind==='udas'?row.uda:row.id);
export function diffRecords(before,after){
 const changes=[];
 for(const kind of ['udas','gastos']){
  const old=new Map(before[kind].map(r=>[recordId(kind,r),r]));
  const next=new Map(after[kind].map(r=>[recordId(kind,r),r]));
  for(const id of new Set([...old.keys(),...next.keys()])){
   const a=old.get(id)??null;let b=next.get(id)??null;
   // Costs derived from expenses are computed by the server, not competing edits to the UDA.
   if(kind==='udas'&&a&&b&&b.costoOrigen==='gastos'){
    b=clone(b);b.costo=a.costo;if('costoOrigen' in a)b.costoOrigen=a.costoOrigen;else delete b.costoOrigen;
   }
   if(!equal(a,b))changes.push({kind,id,before:clone(a),after:clone(b)});
  }
 }
 return changes;
}
export function applyChanges(state,changes){
 const result=clone(state);
 for(const c of changes){const list=result[c.kind],i=list.findIndex(r=>recordId(c.kind,r)===c.id);if(c.after===null){if(i>=0)list.splice(i,1);}else if(i>=0)list[i]=clone(c.after);else list.unshift(clone(c.after));}
 return result;
}
export function canonicalizeCosts(state){
 const totals=new Map();for(const g of state.gastos)totals.set(g.uda,(totals.get(g.uda)||0)+g.monto);
 for(const u of state.udas)if(totals.has(u.uda)||u.costoOrigen==='gastos'){u.costo=Math.round((totals.get(u.uda)||0)*100)/100;u.costoOrigen='gastos';}
 return state;
}
const code=/^[-\p{L}\p{N}_. ]{1,100}$/u;
const text=(v,max=20000)=>typeof v==='string'&&v.length<=max;
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12&&Math.abs(v*100-Math.round(v*100))<0.001;
export function validDate(v,empty=true){return typeof v==='string'&&((empty&&v==='')||(/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v));}
const statuses=new Set(['Por certificar','Esperando VoBo','Por programar','En obra','En cierre','Por cobrar','Pagada','En pausa','Cancelada','Desestimada','Certificación','En Espera','Trabajos Iniciados','Pausado','Completado','Cancelado','Desestimado']);
function safeTree(v,depth=0){
 if(depth>8)return false;
 if(v===null||typeof v==='boolean')return true;
 if(typeof v==='string')return text(v);
 if(typeof v==='number')return Number.isFinite(v);
 if(Array.isArray(v))return v.length<=50000&&v.every(x=>safeTree(x,depth+1));
 return plain(v)&&Object.entries(v).every(([k,x])=>!['__proto__','constructor','prototype'].includes(k)&&safeTree(x,depth+1));
}
export function validateRecord(kind,r){
 if(!plain(r)||!safeTree(r)||!text(r.uda,100)||!code.test(r.uda))return 'Código de asignación inválido.';
 if(kind==='udas'){
  for(const k of ['sucursal','region','cr','desc'])if(!text(r[k],k==='desc'?20000:300))return `El campo ${k} debe ser texto.`;
  if(!statuses.has(r.estatus))return 'Estatus de asignación inválido.';
  if(!money(r.costo)||!money(r.venta))return 'Costo o venta inválidos; usa importes positivos con hasta dos decimales.';
  for(const k of ['prov','encargado','tipo','fichero','folio','comentarios','cobro','direccion','os'])if(k in r&&!text(r[k]))return `El campo ${k} debe ser texto.`;
  for(const k of ['fAsig','fCertProg','fVisitaCert','fCert','fCot','fIni','fLim','fFin','fFact','fPago'])if(k in r&&!validDate(r[k]))return `Fecha inválida en ${k}.`;
  // Zero explicitly means no deadline; absent values still use normal defaults.
  for(const k of ['slaCert','slaExec','slaClose','slaPay'])if(k in r&&(!Number.isInteger(r[k])||r[k]<0||r[k]>730))return `Plazo inválido en ${k}.`;
  for(const k of ['alcancesPend','accesos','cert','caratula','actaIni','actaEnt','ppt','vobo','montoAprobado'])if(k in r&&typeof r[k]!=='boolean')return `El campo ${k} debe ser sí o no.`;
  if('costoOrigen' in r&&!['gastos','manual'].includes(r.costoOrigen))return 'Origen del costo inválido.';
  if('documentos' in r&&(!Array.isArray(r.documentos)||r.documentos.length>100||r.documentos.some(d=>!plain(d)||!text(d.id,36)||!/^[-a-zA-Z0-9]{1,36}$/.test(d.id)||!text(d.nombre,200)||!d.nombre.trim()||!text(d.tipo,80)||!text(d.url,2000)||!validDocumentUrl(d.url))||new Set(r.documentos.map(d=>d.id)).size!==r.documentos.length))return 'Revisa los documentos: máximo 100 enlaces HTTPS válidos con nombre y tipo.';
  if('visitas' in r&&(!Array.isArray(r.visitas)||r.visitas.length>1000||r.visitas.some(v=>!plain(v)||!validDate(v.f,false)||!text(v.n,2000))))return 'Cada visita necesita una fecha válida y una nota de texto.';
 }else if(kind==='gastos'){
  if(!Number.isSafeInteger(r.id)||r.id<=0||!money(r.monto))return 'Identificador o monto de gasto inválidos.';
  if('fecha' in r&&!validDate(r.fecha))return 'Fecha de gasto inválida.';
  for(const k of ['sucursal','cr','cat','concepto','comprobante','folio','comercio','formaPago','registradoPor','gastadoPor'])if(k in r&&!text(r[k]))return `El campo ${k} del gasto debe ser texto.`;
 }else return 'Tipo de registro inválido.';
 return null;
}
export function validateState(data){
 if(!plain(data)||!Array.isArray(data.udas)||!Array.isArray(data.gastos)||data.udas.length>10000||data.gastos.length>50000)return 'Formato de respaldo inválido.';
 const codes=new Set(),ids=new Set();
 for(const u of data.udas){const e=validateRecord('udas',u);if(e)return e;if(codes.has(u.uda))return 'Hay códigos de asignación duplicados.';codes.add(u.uda);}
 for(const g of data.gastos){const e=validateRecord('gastos',g);if(e)return e;if(ids.has(g.id))return 'Hay identificadores de gasto duplicados.';ids.add(g.id);if(!codes.has(g.uda))return 'Un gasto no tiene una asignación existente.';}
 return null;
}
export function validatePatch(payload){
 if(!plain(payload)||!text(payload.requestId,36)||!/^\w{8}-\w{4}-4\w{3}-[89ab]\w{3}-\w{12}$/i.test(payload.requestId)||!Array.isArray(payload.changes)||payload.changes.length<1||payload.changes.length>10000)return 'Solicitud de guardado inválida.';
 const seen=new Set();
 for(const c of payload.changes){
  if(!plain(c)||!['udas','gastos'].includes(c.kind)||!text(c.id,100)||(c.before===null&&c.after===null))return 'Cambio de registro inválido.';
  if(seen.has(c.kind+':'+c.id))return 'Registro repetido en la solicitud.';seen.add(c.kind+':'+c.id);
  for(const r of [c.before,c.after])if(r!==null){const error=validateRecord(c.kind,r);if(error)return error;if(recordId(c.kind,r)!==c.id)return 'El identificador del registro no coincide.';}
 }
 return null;
}
export function normalizeUdaRecord(u){
 const o={slaCert:7,slaExec:15,slaClose:7,slaPay:120,alcancesPend:false,fCot:'',fFact:'',fPago:'',fichero:'Correctivo',folio:'',...u};
 if(!Array.isArray(o.visitas))o.visitas=[];
 const extraMeta={};
 if(typeof o.hCertProg==='string'&&o.hCertProg){extraMeta.hCertProg=o.hCertProg;}delete o.hCertProg;
 if(typeof o.hIni==='string'&&o.hIni){extraMeta.hIni=o.hIni;}delete o.hIni;
 o.visitas=o.visitas.map(v=>{
  if(!plain(v))return v;
  let n=typeof v.n==='string'?v.n:'';
  if(typeof v.h==='string'&&/^\d{2}:\d{2}$/.test(v.h)&&!n.startsWith('['+v.h+']')&&!n.startsWith('__META__:')){
   n=n?('['+v.h+'] '+n):('['+v.h+']');
  }
  return {f:v.f,n};
 });
 if(Object.keys(extraMeta).length){
  const idx=o.visitas.findIndex(v=>plain(v)&&typeof v.n==='string'&&v.n.startsWith('__META__:'));
  let cur={};
  if(idx>=0){try{cur=JSON.parse(o.visitas[idx].n.slice(9))||{};}catch{}}
  const merged={...cur,...extraMeta};
  const entry={f:'2099-12-31',n:'__META__:'+JSON.stringify(merged)};
  if(idx>=0)o.visitas[idx]=entry;else o.visitas.push(entry);
 }
 if(!o.tipo){const d=o.desc||'';o.tipo=d.includes('PERSIANA')?'PIC':d.includes('ATM')||d.includes('cajero')?'RAS':d.includes('PISO')?'Interceramic':'General';}
 if(o.slaPay===15)o.slaPay=120;if(o.encargado===undefined)o.encargado='';
 o.estatus=({'Certificación':'Por certificar','En Espera':o.fCert?'Esperando VoBo':'Por certificar','Trabajos Iniciados':'En obra','Pausado':'En pausa','Completado':o.fPago?'Pagada':'Por cobrar','Cancelado':'Cancelada','Desestimado':'Desestimada'})[o.estatus]||o.estatus;
 return o;
}
