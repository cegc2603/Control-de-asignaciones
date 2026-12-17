export const groups=[
 {title:'Qué puede consultar',items:[['gantt.view','Asignaciones activas y cronograma'],['completed.view','Obras completadas y cobranza'],['cancelled.view','Asignaciones canceladas o desestimadas'],['expenses.view','Gastos de las asignaciones visibles'],['finance.view','Importes: costos, ventas y utilidades'],['history.view','Historial de las asignaciones visibles']]},
 {title:'Qué puede modificar',items:[['assignments.create','Crear asignaciones'],['assignments.edit','Editar datos generales y estatus'],['deadlines.edit','Cambiar fechas y plazos'],['documents.edit','Marcar documentos y autorizaciones'],['visits.edit','Agregar, editar y quitar visitas'],['finance.edit','Cambiar importes manuales y datos de cobro'],['expenses.create','Capturar gastos'],['assignments.delete','Eliminar asignaciones'],['expenses.delete','Eliminar gastos'],['regions.manage','Agregar estados al catálogo']]},
 {title:'Documentos, Drive, Excel y PDF',items:[['documents.view','Consultar documentos y abrir enlaces (Ver)'],['links.add','Agregar enlaces de archivos o carpetas'],['links.delete','Quitar enlaces de documentos'],['excel.read','Leer carátulas Excel o PDF y revisar importes'],['excel.apply','Aplicar la venta leída desde Excel o PDF']]},
 {title:'Respaldos y recuperación',items:[['data.export','Descargar los datos que puede consultar'],['data.import','Restaurar un respaldo completo'],['history.restore','Recuperar valores anteriores del historial']]}
];
export const keys=groups.flatMap(g=>g.items.map(i=>i[0]));
export const viewKeys=['gantt.view','completed.view','cancelled.view'];
export const defaults=()=>Object.fromEntries(keys.map(k=>[k,['gantt.view','completed.view','cancelled.view','expenses.view','finance.view','history.view','documents.view'].includes(k)]));
export const full=()=>Object.fromEntries(keys.map(k=>[k,true]));
export const effective=account=>{if(account?.role==='admin')return full();const p=account?.permissions||{},legacy={'documents.view':true,'links.add':p['documents.edit']===true,'links.delete':p['documents.edit']===true,'excel.read':p['finance.edit']===true,'excel.apply':p['finance.edit']===true};return Object.fromEntries(keys.map(k=>[k,k in p?p[k]===true:legacy[k]===true]));};
export const allows=(account,key)=>account?.enabled!==false&&effective(account)[key]===true;
export const dependencies={
 'links.add':['documents.view'],'links.delete':['documents.view'],'excel.read':['finance.view'],'excel.apply':['excel.read','finance.view'],
 'finance.edit':['finance.view'],'expenses.create':['expenses.view','finance.view'],'expenses.delete':['expenses.view','finance.view'],
 'data.import':[...viewKeys,'expenses.view','finance.view','documents.view'], 'history.restore':[...viewKeys,'expenses.view','finance.view','history.view','documents.view']
};
const needsCategory=k=>['documents.view','links.add','links.delete','excel.read','excel.apply'].includes(k)||k==='expenses.view'||k==='history.view'||k==='data.export'||k.endsWith('.edit')||k==='assignments.create'||k==='assignments.delete';
export function validatePermissions(p){
 if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!keys.includes(k)||typeof p[k]!=='boolean'))return 'La lista de permisos no es válida.';
 for(const [key,deps] of Object.entries(dependencies))if(p[key]&&deps.some(d=>!p[d]))return 'El permiso seleccionado necesita habilitar también sus consultas relacionadas.';
 for(const key of keys)if(p[key]&&needsCategory(key)&&!viewKeys.some(k=>p[k]))return 'Selecciona al menos una categoría de asignaciones para estos permisos.';
 return null;
}
export function setPermission(p,key,value){
 const result=Object.fromEntries(keys.map(k=>[k,p[k]===true]));result[key]=value;
 if(value){const grant=k=>{result[k]=true;for(const d of dependencies[k]||[])grant(d);if(needsCategory(k)&&!viewKeys.some(v=>result[v]))result['gantt.view']=true;};grant(key);}
 else{let changed;do{changed=false;for(const k of keys)if(result[k]&&((dependencies[k]||[]).some(d=>!result[d])||(needsCategory(k)&&!viewKeys.some(v=>result[v])))){result[k]=false;changed=true;}}while(changed);}
 return result;
}
export function viewKey(row){return ['Cancelado','Cancelada','Desestimado','Desestimada'].includes(row?.estatus)?'cancelled.view':['Completado','Completada','Por cobrar','Pagada'].includes(row?.estatus)?'completed.view':'gantt.view';}
export const canViewUda=(account,row)=>!!row&&allows(account,viewKey(row));
export function filterState(data,account){
 const visible=data.udas.filter(u=>canViewUda(account,u)),codes=new Set(visible.map(u=>u.uda)),money=allows(account,'finance.view');
 return {udas:visible.map(u=>{const row=money?structuredClone(u):{...structuredClone(u),costo:0,venta:0};if(!allows(account,'documents.view'))delete row.documentos;return row;}),gastos:allows(account,'expenses.view')?data.gastos.filter(g=>codes.has(g.uda)).map(g=>money?structuredClone(g):{...structuredClone(g),monto:0}):[]};
}
export function filterChanges(changes,account,context){
 const visible=new Set(context.udas.filter(u=>canViewUda(account,u)).map(u=>u.uda)),money=allows(account,'finance.view');
 return changes.flatMap(c=>{
  if(c.kind==='udas'){
   const before=canViewUda(account,c.before)?structuredClone(c.before):null,after=canViewUda(account,c.after)?structuredClone(c.after):null;
   if(!before&&!after)return [];if(!allows(account,'documents.view')){if(before)delete before.documentos;if(after)delete after.documentos;}if(!money){if(before){before.costo=0;before.venta=0;}if(after){after.costo=0;after.venta=0;}}return [{...c,before,after}];
  }
  if(c.kind!=='gastos'||!allows(account,'expenses.view')||!visible.has((c.after||c.before)?.uda))return [];
  const result=structuredClone(c);if(!money){if(result.before)result.before.monto=0;if(result.after)result.after.monto=0;}return [result];
 });
}
export const fieldPermissions={
 uda:'assignments.edit',sucursal:'assignments.edit',cr:'assignments.edit',os:'assignments.edit',direccion:'assignments.edit',desc:'assignments.edit',region:'assignments.edit',estatus:'assignments.edit',prov:'assignments.edit',encargado:'assignments.edit',tipo:'assignments.edit',fichero:'assignments.edit',folio:'assignments.edit',comentarios:'assignments.edit',
 fAsig:'deadlines.edit',fCertProg:'deadlines.edit',fVisitaCert:'deadlines.edit',fCert:'deadlines.edit',fCot:'deadlines.edit',fIni:'deadlines.edit',fLim:'deadlines.edit',fFin:'deadlines.edit',alcancesPend:'deadlines.edit',slaCert:'deadlines.edit',slaExec:'deadlines.edit',slaClose:'deadlines.edit',slaPay:'deadlines.edit',
 accesos:'documents.edit',cert:'documents.edit',caratula:'documents.edit',actaIni:'documents.edit',actaEnt:'documents.edit',ppt:'documents.edit',vobo:'documents.edit',
 documentos:'documents.edit',visitas:'visits.edit',costo:'finance.edit',montoAprobado:'finance.edit',venta:'finance.edit',fFact:'finance.edit',fPago:'finance.edit',cobro:'finance.edit'
};
export function limitDraft(base,data,account,options={}){
 const previous=filterState(base,account),local=filterState(data,account),result=structuredClone(previous);
 for(const row of local.udas){const old=previous.udas.find(u=>u.uda===row.uda);if(!old){if(allows(account,'assignments.create'))result.udas.push(row);continue;}const merged=structuredClone(old);for(const [k,v] of Object.entries(row))if(canWriteField(account,k,{excel:options.excel===true}))merged[k]=v;result.udas[result.udas.findIndex(u=>u.uda===row.uda)]=merged;}
 if(allows(account,'assignments.delete'))result.udas=result.udas.filter(u=>local.udas.some(r=>r.uda===u.uda));
 if(allows(account,'expenses.create'))for(const row of local.gastos)if(!previous.gastos.some(g=>g.id===row.id))result.gastos.push(row);
 if(allows(account,'expenses.delete'))result.gastos=result.gastos.filter(g=>local.gastos.some(r=>r.id===g.id));
 if(account.role==='admin')result.gastos=structuredClone(local.gastos);
 const codes=new Set(result.udas.map(u=>u.uda));result.gastos=result.gastos.filter(g=>codes.has(g.uda));return result;
}

export function canWriteField(account,key,{excel=false}={}){if(key==='documentos')return allows(account,'links.add')||allows(account,'links.delete');if(key==='venta'&&excel&&allows(account,'excel.apply'))return true;return !!fieldPermissions[key]&&allows(account,fieldPermissions[key]);}
export function canChangeLinks(account,before=[],after=[]){const removed=before.some(b=>!after.some(a=>JSON.stringify(a)===JSON.stringify(b))),added=after.some(a=>!before.some(b=>JSON.stringify(a)===JSON.stringify(b)));return (!removed||allows(account,'links.delete'))&&(!added||allows(account,'links.add'));}
