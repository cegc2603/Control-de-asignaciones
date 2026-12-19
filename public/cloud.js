let currentAccount=null,serverVersion=0,dirty=false,saving=false,conflict=false,saveGeneration=0,userList=[];
let Core,Access,DocTools,baseState={udas:[],gastos:[]},pendingWrite=null,formDraft=null,availableDraft=null,editEpoch=0,storageFailed=false;
const coreReady=Promise.all([import('/core.mjs'),import('/permissions.mjs'),import('/document-tools.mjs')]).then(([core,access,documents])=>{Core=core;Access=access;DocTools=documents;});
const snapshot=()=>Core.clone({udas,gastos});
const normalizeState=data=>({udas:data.udas.map(normalizeUda),gastos:Core.clone(data.gastos)});
const hasEditor=()=>selectedUdaIndex!==null||!!document.querySelector('.modal.open');
const apiReads=new Set(['state','session','users','regions','history','history-detail','export']);
const apiFlights=new Map();let apiWriteEpoch=0;
function api(action,payload={}){
 const read=apiReads.has(action);if(!read)apiWriteEpoch++;
 const key=(read||payload.requestId)?JSON.stringify([getCurrentUser(),action,read?apiWriteEpoch:0,payload]):null;
 if(key&&apiFlights.has(key))return apiFlights.get(key);
 const request=apiRequest(action,payload);
 if(key){apiFlights.set(key,request);const clear=()=>{if(apiFlights.get(key)===request)apiFlights.delete(key);};request.then(clear,clear);}
 return request;
}
async function apiRequest(action,payload={}){
 const timeoutMs=action==='expediente-drive'?50000:25000;
 let response;try{response=await fetch('/api/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),credentials:'same-origin',signal:AbortSignal.timeout(timeoutMs)});}catch(error){throw new Error(['TimeoutError','AbortError'].includes(error.name)?'El servidor tardó demasiado. Tu borrador está conservado; reintenta guardar.':'Sin conexión con el servidor. Tu borrador está conservado; reintenta guardar.');}
 let data;try{data=await response.json();}catch{throw new Error('Respuesta inválida del servidor. Reintenta; tu borrador está conservado.');}
 const account=data.account||(['login','session'].includes(action)&&data.username?data:null);if(account&&typeof acceptAccount==='function')data.accessChanged=acceptAccount(account);
 if(!response.ok){if(response.status===401&&action!=='login'&&currentAccount&&typeof acceptAccount==='function')acceptAccount({...currentAccount,enabled:false});const e=new Error(data.error||'No se pudo completar la operación.');e.status=response.status;throw e;}return data;
}
function syncStatus(text,state='ok'){
 document.getElementById('conflict-review').classList.toggle('hidden',!conflict);
 const el=document.getElementById('sync-status');el.textContent=text+(storageFailed&&(dirty||formDraft)?' · Descarga un respaldo; el almacenamiento local no está disponible.':'');el.dataset.state=state;
 document.getElementById('retry-save').classList.toggle('hidden',state!=='error'&&!dirty);
}
function getCurrentUser(){return currentAccount?.username||'';}
function refreshViews(){updateNavCounters();renderAll();if(typeof renderCalendarioView==='function')renderCalendarioView();renderCompletadasView();renderCanceladasView();renderGastosView();if(typeof renderProyeccionesView==='function')renderProyeccionesView();fillEncargados();if(typeof applyPermissionUI==='function')applyPermissionUI();if(typeof syncStateOptions==='function')syncStateOptions();}
let draftTabId;
try{draftTabId=sessionStorage.getItem('bbva_draft_tab');if(!draftTabId){draftTabId=crypto.randomUUID();sessionStorage.setItem('bbva_draft_tab',draftTabId);}}catch{draftTabId=crypto.randomUUID();}
const draftPrefix=()=> 'bbva_draft_v2:'+getCurrentUser()+':';
const draftKey=()=>draftPrefix()+draftTabId;
function persistDraft(){
 if(!Core||!currentAccount||(typeof hasAnyWrite==='function'&&!hasAnyWrite()))return;
 try{
  if(!dirty&&!saving&&!formDraft&&!availableDraft)localStorage.removeItem(draftKey());
  else if(!availableDraft)localStorage.setItem(draftKey(),JSON.stringify({schema:2,username:getCurrentUser(),savedAt:new Date().toISOString(),base:baseState,data:snapshot(),pendingWrite,form:formDraft,access:accountAccessSignature}));
  storageFailed=false;
 }catch{storageFailed=true;}
}
function showDraftBanner(){document.getElementById('draft-banner').classList.toggle('hidden',!availableDraft);}
function readDraft(){
 if(!hasAnyWrite())return;
 try{
  const keys=[draftKey(),...Object.keys(localStorage).filter(k=>k.startsWith(draftPrefix())&&k!==draftKey())];
  for(const key of keys){const value=JSON.parse(localStorage.getItem(key)||'null');if(value?.schema===2&&value.username===getCurrentUser()&&value.base&&value.data&&!Core.validateState(value.base)&&!Core.validateState(value.data)){availableDraft={...value,base:Access.filterState(value.base,currentAccount),data:Access.limitDraft(value.base,value.data,currentAccount,{excel:value.form?.excelSale===true||value.pendingWrite?.payload?.source==='excel'}),pendingWrite:value.access===accountAccessSignature?value.pendingWrite:null,storageKey:key};break;}}
 }catch{storageFailed=true;}
 showDraftBanner();
}
function discardDraft(){if(!confirm('¿Descartar el borrador guardado en este dispositivo?'))return;const key=availableDraft?.storageKey||draftKey();availableDraft=null;try{localStorage.removeItem(key);}catch{}showDraftBanner();}
function captureForm(scope){
 const root=document.getElementById(scope);if(!root||!root.classList.contains('open')||!hasAnyWrite())return;
 formDraft={scope,uda:scope==='drawer'?udas[selectedUdaIndex]?.uda:null,values:[...root.querySelectorAll('input[id],select[id],textarea[id]')].filter(el=>el.type!=='password'&&el.type!=='file'&&(!el.readOnly||(el.id==='edit-venta'&&excelSalePending&&can('excel.apply')))&&!el.disabled).map(el=>({id:el.id,value:el.value,checked:el.checked})),excelSale:scope==='drawer'?excelSalePending:false,documents:scope==='drawer'?Core.clone(drawerDocuments):null,visitas:scope==='drawer'?Core.clone(drawerVisitas):null};persistDraft();
}
function recoverDraft(){
 const draft=availableDraft;if(!draft||!hasAnyWrite())return;
 baseState=normalizeState(draft.base);udas=normalizeState(draft.data).udas;gastos=Core.clone(draft.data.gastos);pendingWrite=draft.pendingWrite?.action==='import'?draft.pendingWrite:null;
 dirty=Core.diffRecords(baseState,snapshot()).length>0||!!pendingWrite;conflict=false;availableDraft=null;showDraftBanner();refreshViews();
 const form=draft.form;
 if(form){
  if(form.scope==='drawer'){const i=udas.findIndex(u=>u.uda===form.uda);if(i>=0)openDrawer(i);}
  else if(form.scope==='newModal')openNewUdaModal();else if(form.scope==='gastoModal')openNewGastoModal();
  const root=document.getElementById(form.scope);
  if(root?.classList.contains('open')){for(const field of form.values){const input=root.querySelector('#'+CSS.escape(field.id));if(input&&!input.readOnly&&!input.disabled){input.value=field.value;if(input.type==='checkbox')input.checked=field.checked;}}if(form.scope==='drawer'&&(can('links.add')||can('links.delete'))){drawerDocuments=Core.clone(form.documents??drawerDocuments);renderWorkDocuments();}if(form.scope==='drawer'&&can('visits.edit')){drawerVisitas=Core.clone(form.visitas||[]);renderVisitasEditor();}if(form.scope==='drawer'&&form.excelSale&&can('excel.apply')){excelSalePending=true;const value=form.values.find(v=>v.id==='edit-venta');if(value)document.getElementById('edit-venta').value=value.value;}formDraft=form;}
 }
 persistDraft();
 if(!storageFailed&&draft.storageKey&&draft.storageKey!==draftKey()){try{const original=JSON.parse(localStorage.getItem(draft.storageKey)||'null');if(original?.savedAt===draft.savedAt)localStorage.removeItem(draft.storageKey);}catch{}}
 syncStatus(dirty?'Borrador recuperado. Revisa y guarda los cambios.':'Formulario recuperado. Revisa y pulsa Guardar.',dirty?'error':'ok');
}
async function loadState(){
 const result=await api('state');serverVersion=result.version;baseState=normalizeState(result.data);udas=Core.clone(baseState.udas);gastos=Core.clone(baseState.gastos);dirty=false;conflict=false;pendingWrite=null;accessNeedsReload=false;
 refreshViews();syncStatus('Guardado en servidor · '+getCurrentUser());
}
async function enterApp(){
 await coreReady;await loadState();await loadStateCatalog();document.getElementById('session-loading').classList.add('hidden');document.getElementById('login').classList.add('hidden');document.getElementById('app').classList.remove('hidden');readDraft();
 setTimeout(()=>{renderAll();scrollToToday();},150);
}
async function doLogin(e){
 e.preventDefault();const btn=document.getElementById('loginBtn'),err=document.getElementById('loginErr');if(btn.disabled)return false;btn.disabled=true;btn.textContent='Verificando…';err.textContent='';
 try{await coreReady;currentAccount=await api('login',{username:document.getElementById('loginUser').value.trim().toLowerCase(),password:document.getElementById('loginPass').value});document.getElementById('loginPass').value='';await enterApp();}
 catch(error){err.textContent=error.message;}finally{btn.disabled=false;btn.textContent='Entrar';}return false;
}
async function logout(){persistDraft();if((dirty||saving||formDraft)&&!confirm('Hay un borrador sin guardar en el servidor. Se conservará en este dispositivo. ¿Cerrar sesión?'))return;try{await api('logout');location.reload();}catch(e){alert(e.message);}}
function applyAcknowledgement(result,sentState){
 const local=snapshot(),remaining=Core.diffRecords(sentState,local),code=selectedUdaIndex===null?null:udas[selectedUdaIndex]?.uda;
 const oldBase=code?baseState.udas.find(u=>u.uda===code):null,oldLocal=code?local.udas.find(u=>u.uda===code):null;
 let fresh=normalizeState(result.data),merged=Core.canonicalizeCosts(Core.applyChanges(fresh,remaining));
 // An editor keeps the record it originally opened as its comparison baseline.
 const sentOpenedRecord=typeof pendingWrite!=='undefined'&&pendingWrite&&(pendingWrite.action==='import'||pendingWrite.payload?.changes?.some(c=>c.kind==='udas'&&c.id===code));
 if(code&&oldBase&&oldLocal&&!sentOpenedRecord&&!(typeof drawerSaving!=='undefined'&&drawerSaving)){fresh=Core.applyChanges(fresh,[{kind:'udas',id:code,after:oldBase}]);merged=Core.applyChanges(merged,[{kind:'udas',id:code,after:oldLocal}]);}
 Core.canonicalizeCosts(merged);baseState=fresh;udas=merged.udas;gastos=merged.gastos;serverVersion=result.version;
 if(code)selectedUdaIndex=udas.findIndex(u=>u.uda===code);
 dirty=Core.diffRecords(baseState,snapshot()).length>0;refreshViews();refreshCostEditor();
}
async function saveData(){
 if(!Core)await coreReady;if(typeof hasAnyWrite==='function'&&!hasAnyWrite())return false;dirty=true;saveGeneration++;updateNavCounters();persistDraft();
 if(availableDraft){syncStatus('Recupera o descarta primero el borrador de este dispositivo.','error');return false;}
 if(conflict){syncStatus('Conflicto: conserva tu borrador y actualiza antes de continuar.','error');return false;}
 if(saving)return false;saving=true;let success=true;
 while(dirty&&!conflict){
  if(!pendingWrite){const data=snapshot(),changes=Core.diffRecords(baseState,data);if(!changes.length){dirty=false;break;}
   const payload={requestId:crypto.randomUUID(),changes,...(typeof excelSalePending!=='undefined'&&excelSalePending?{source:'excel'}:{})},error=Core.validatePatch(payload);if(error){syncStatus(error,'error');success=false;break;}pendingWrite={action:'patch',payload,sentState:data};}
  persistDraft();syncStatus('Guardando cambios…','saving');
  try{const sent=pendingWrite;const result=await api(sent.action,sent.payload);applyAcknowledgement(result,sent.sentState);pendingWrite=null;persistDraft();}
  catch(e){success=false;conflict=e.status===409;if(e.status===400||e.status===403)pendingWrite=null;persistDraft();syncStatus(e.message||'Sin conexión. Tu borrador está conservado; reintenta guardar.','error');break;}
 }
 saving=false;if(success)syncStatus('Guardado en servidor · '+getCurrentUser());persistDraft();return success;
}
async function pollState(force=false){
 if(!currentAccount)return;
 if(dirty||saving||availableDraft||hasEditor()){try{await api('session');}catch(e){if(e.status===401)syncStatus('Sesión vencida o acceso desactivado.','error');}return;}
 const epoch=editEpoch,generation=saveGeneration;
 try{const result=await api('state');
  if(epoch!==editEpoch||generation!==saveGeneration||dirty||saving||availableDraft||hasEditor())return;
  if(force||result.accessChanged||(typeof accessNeedsReload!=='undefined'&&accessNeedsReload)||result.version!==serverVersion){baseState=normalizeState(result.data);serverVersion=result.version;udas=Core.clone(baseState.udas);gastos=Core.clone(baseState.gastos);if(typeof accessNeedsReload!=='undefined')accessNeedsReload=false;refreshViews();syncStatus('Actualizado desde el servidor');}
 }catch(e){if(e.status===401)syncStatus('Sesión vencida. Tu borrador se conserva; inicia sesión de nuevo.','error');}
}
async function renderSettingsUsers(){
 try{userList=(await api('users')).users;const list=document.getElementById('settings-user-list');list.replaceChildren();
  for(const user of userList){const row=document.createElement('div');row.className='user-row';const name=document.createElement('b');name.textContent=user.u+(user.role==='admin'?' · Administrador':'');row.append(name);
   const buttons=document.createElement('div');const change=document.createElement('button');change.className='btn btn-line';change.textContent='Cambiar contraseña';change.onclick=()=>openChangePassModal(user.u);buttons.append(change);
   if(currentAccount.role==='admin'&&user.role!=='admin'){const remove=document.createElement('button');remove.className='btn btn-text-danger';remove.textContent='Quitar';remove.onclick=()=>removeAppUser(user.u);buttons.append(remove);}row.append(buttons);list.append(row);
  }
  document.getElementById('new-user-name').closest('.g2').classList.toggle('hidden',currentAccount.role!=='admin');
  document.querySelector('[onclick="addNewAppUser()"]').classList.toggle('hidden',currentAccount.role!=='admin');
 }catch(e){alert(e.message);}
}
function openSettings(){renderSettingsUsers();document.getElementById('settingsModal').classList.add('open');}
async function submitChangePassword(){
 const password=document.getElementById('cp-new-pass').value;if(password!==document.getElementById('cp-confirm-pass').value)return alert('Las contraseñas no coinciden.');
 try{await api('password',{username:changePassTargetUser||getCurrentUser(),password});closeChangePassModal();alert('Contraseña actualizada en el servidor. Las otras sesiones de ese usuario se cerraron.');}catch(e){alert(e.message);}
}
async function addNewAppUser(){
 const u=document.getElementById('new-user-name'),p=document.getElementById('new-user-pass');
 try{await api('user-create',{username:u.value.trim().toLowerCase(),password:p.value});u.value='';p.value='';await renderSettingsUsers();alert('Usuario creado en el servidor.');}catch(e){alert(e.message);}
}
async function removeAppUser(username){if(!confirm('¿Quitar el acceso a '+username+'?'))return;try{await api('user-delete',{username});await renderSettingsUsers();}catch(e){alert(e.message);}}
async function importJSON(e){
 const file=e.target.files[0];if(!file)return;
 try{
  if(!can('data.import'))throw new Error('Tu cuenta no puede restaurar respaldos.');
  if(dirty||saving||availableDraft)throw new Error('Primero guarda o revisa tu borrador.');
  const parsed=JSON.parse(await file.text());const data=normalizeState(Array.isArray(parsed)?{udas:parsed,gastos}:parsed);const error=Core.validateState(data);if(error)throw new Error(error);
  if(!confirm(`Restaurar ${data.udas.length} asignaciones y ${data.gastos.length} gastos reemplazará los datos compartidos. ¿Ya descargaste un respaldo y deseas continuar?`))return;
  pendingWrite={action:'import',payload:{requestId:crypto.randomUUID(),version:serverVersion,data},sentState:Core.clone(data)};udas=data.udas;gastos=data.gastos;dirty=true;persistDraft();
  if(await saveData()){closeSettings();alert('Respaldo restaurado en el servidor.');}
 }catch(error){alert(error.message);}finally{e.target.value='';}
}
window.addEventListener('beforeunload',e=>{persistDraft();if(dirty||saving||formDraft){e.preventDefault();e.returnValue='';}});
window.addEventListener('pagehide',persistDraft);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistDraft();});
window.addEventListener('online',()=>{if(dirty&&!conflict&&!availableDraft&&!hasEditor())saveData();});
setInterval(()=>pollState(),15000);
window.onload=async()=>{try{await coreReady;currentAccount=await api('session');await enterApp();}catch(e){
 if(e.status===401){document.getElementById('session-loading').classList.add('hidden');document.getElementById('login').classList.remove('hidden');document.getElementById('loginUser').focus();}
 else{document.getElementById('session-loading-message').textContent='No se pudo cargar el sistema. '+e.message;document.getElementById('session-retry').classList.remove('hidden');}
}};
// Keep keyboard focus in the active editor or modal and restore it on close.
let focusScope=null,returnFocus=null;
const openScope=()=>[...document.querySelectorAll('.modal.open')].at(-1)||document.querySelector('.drawer.open');
const focusables=scope=>[...scope.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')].filter(el=>!el.disabled&&el.tabIndex>=0&&el.getClientRects().length);
new MutationObserver(()=>{
 const scope=openScope();document.getElementById('drawer').inert=!document.getElementById('drawer').classList.contains('open')||!!document.querySelector('.modal.open');if(scope===focusScope)return;
 if(scope){if(!focusScope)returnFocus=document.activeElement;scope.setAttribute('role','dialog');scope.setAttribute('aria-modal','true');focusScope=scope;requestAnimationFrame(()=>{if(!scope.contains(document.activeElement))focusables(scope)[0]?.focus();});}
 else {focusScope=null;returnFocus?.focus();returnFocus=null;}
}).observe(document.getElementById('app'),{attributes:true,attributeFilter:['class'],subtree:true});
document.addEventListener('keydown',e=>{const scope=openScope();if(e.key!=='Tab'||!scope)return;const list=focusables(scope);if(!list.length)return;if(e.shiftKey&&document.activeElement===list[0]){e.preventDefault();list.at(-1).focus();}else if(!e.shiftKey&&document.activeElement===list.at(-1)){e.preventDefault();list[0].focus();}});
for(const region of document.querySelectorAll('.tbl-scroll,#right-gantt,#left-list')){
 region.tabIndex=0;region.setAttribute('role','region');
 region.setAttribute('aria-label',region.id==='right-gantt'?'Cronograma, desplázate para recorrer las fechas':region.id==='left-list'?'Lista de asignaciones':region.closest('.page-card')?.querySelector('h2')?.textContent||'Registros de la tabla');
}

for(const field of document.querySelectorAll('.f,.mf')){const label=field.querySelector('label'),input=field.querySelector('input,select,textarea');if(label&&input?.id&&!label.contains(input))label.htmlFor=input.id;}
document.getElementById('left-list').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.row')){e.preventDefault();e.target.click();}});
// Drafts capture business forms only; passwords and authentication fields are never stored.
for(const type of ['input','change','click'])document.addEventListener(type,e=>{
 // Reading or reviewing a file is not a business edit. Applying its sale
 // explicitly captures the resulting amount through applyExcelSale().
 if(e.target.id==='caratula-file'||e.target.id?.startsWith('excel-'))return;
 if(type==='click'&&!e.target.closest('[onclick^="addVisita"],[onclick^="removeVisita"],.uda-opt'))return;
 const scope=e.target.closest('#drawer.open,#newModal.open,#gastoModal.open');if(scope&&Core)captureForm(scope.id);
});
for(const name of ['openDrawer','openNewUdaModal','openNewGastoModal','openSettings']){
 const original=window[name];window[name]=function(...args){
  if(availableDraft){alert('Hay un borrador pendiente: recupéralo o descártalo primero.');return;}
  editEpoch++;const result=original.apply(this,args);
  if(name==='openDrawer')refreshCostEditor();
  return result;
 };
}
for(const [name,scope] of [['closeDrawer','drawer'],['closeNewUdaModal','newModal'],['closeGastoModal','gastoModal'],['closeSettings','settingsModal']]){
 const original=window[name];window[name]=function(...args){editEpoch++;const result=original.apply(this,args);if(formDraft?.scope===scope){formDraft=null;persistDraft();}return result;};
}
function downloadDraft(){
 const value=availableDraft||{data:snapshot(),form:formDraft,base:baseState};
 const blob=new Blob([JSON.stringify({...value.data,bbvaDraft:{form:value.form,base:value.base}},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='borrador_bbva_'+getCurrentUser()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
const fieldName={uda:'Asignación',sucursal:'Sucursal',os:'OS',direccion:'Dirección',region:'Región',estatus:'Estatus',desc:'Descripción',costo:'Costo',venta:'Venta',montoAprobado:'Monto aprobado',monto:'Monto',comentarios:'Comentarios',visitas:'Visitas',prov:'Proveedor',encargado:'Encargado',fIni:'Inicio de obra',fFin:'Fin de obra',fCert:'Certificación',concepto:'Concepto',fecha:'Fecha',id:'Identificador',cr:'CR',cat:'Categoría',folio:'Folio',comercio:'Comercio',formaPago:'Forma de pago',gastadoPor:'Gastado por',registradoPor:'Registrado por',comprobante:'Comprobante',costoOrigen:'Origen del costo',ppt:'Reporte fotográfico',cert:'Certificación',vobo:'VoBo del supervisor',accesos:'Accesos',caratula:'Carátula',actaIni:'Acta de inicio',actaEnt:'Acta de entrega',fAsig:'Llegada del correo',fLim:'Límite compromiso',fFact:'Fecha de factura',fPago:'Fecha de pago',fCot:'Fecha de cotización',slaCert:'Plazo de certificación',slaExec:'Plazo de obra',slaClose:'Plazo de cierre',slaPay:'Plazo de pago',fichero:'Fichero',tipo:'Proyecto',alcancesPend:'Alcances pendientes',cobro:'Cobro',documentos:'Documentos enlazados'};
function renderDifference(container,before,after){
 const list=document.createElement('dl');list.className='change-details';
 for(const key of new Set([...Object.keys(before||{}),...Object.keys(after||{})]))if(!Core.equal(before?.[key],after?.[key])){
  const dt=document.createElement('dt');dt.textContent=fieldName[key]||key;
  const dd=document.createElement('dd');const format=v=>v===undefined?'Sin valor':typeof v==='object'?JSON.stringify(v):String(v);dd.textContent=format(before?.[key])+' → '+format(after?.[key]);list.append(dt,dd);
 }
 container.append(list);
}
let historyCursor=null,historyEntries=[];
async function openHistory(){
 if(document.getElementById('historyModal').classList.contains('open'))return;
 document.getElementById('historyModal').classList.add('open');editEpoch++;historyCursor=null;historyEntries=[];document.getElementById('history-list').replaceChildren();await loadHistory();
}
function closeHistory(){document.getElementById('historyModal').classList.remove('open');editEpoch++;}
let historyLoading=false;
async function loadHistory(){
 if(historyLoading)return;historyLoading=true;
 const status=document.getElementById('history-status'),more=document.getElementById('history-more');status.textContent='Cargando historial…';more.disabled=true;
 try{
  const result=await api('history',historyCursor?{before:historyCursor}:{});
  for(const entry of result.entries){historyEntries.push(entry);const card=document.createElement('article');card.className='history-entry';
   const title=document.createElement('h4');title.textContent=(entry.operation==='restore'?'Restauración':entry.operation==='import'?'Importación':'Cambios')+' · '+entry.actor;
   const time=document.createElement('p');time.className='hint';time.textContent=new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Tijuana'}).format(new Date(entry.created_at));
   const summary=document.createElement('p');summary.textContent=entry.count?entry.records.map(r=>(r.kind==='udas'?'UDA ':'Gasto ')+r.id+' · '+r.action).join('; '):'Respaldo de una versión anterior del sistema.';
   const details=document.createElement('div');const controls=document.createElement('div');controls.className='row-btns';
   if(entry.count){const view=document.createElement('button');view.className='btn btn-line';view.textContent='Ver cambios';view.onclick=async()=>{view.disabled=true;try{const detail=await api('history-detail',{id:entry.id});details.replaceChildren();for(const c of detail.changes){const heading=document.createElement('strong');heading.textContent=(c.kind==='udas'?'UDA ':'Gasto ')+c.id;details.append(heading);renderDifference(details,c.before,c.after);}}catch(e){status.textContent=e.message;}finally{view.disabled=false;}};controls.append(view);
    if(can('history.restore')){const restore=document.createElement('button');restore.className='btn btn-line';restore.textContent='Recuperar valores anteriores';restore.onclick=()=>restoreHistory(entry.id,restore);controls.append(restore);}}
   card.append(title,time,summary,controls,details);document.getElementById('history-list').append(card);
  }
  historyCursor=result.nextCursor||null;more.classList.toggle('hidden',!historyCursor);status.textContent=historyEntries.length?'':'Todavía no hay cambios registrados.';
 }catch(e){status.textContent=e.message;}finally{more.disabled=false;historyLoading=false;}
}
let pendingRestore=null;
async function restoreHistory(id,button){
 if(dirty||saving||availableDraft||formDraft){alert('Guarda o revisa tu borrador antes de recuperar una versión.');return;}
 button.disabled=true;
 try{
  if(!pendingRestore||pendingRestore.historyId!==id){const current=await api('state');if(!confirm('¿Recuperar los valores anteriores de los registros de este cambio? Las demás asignaciones se conservarán y esta restauración quedará en el historial.'))return;pendingRestore={historyId:id,version:current.version,requestId:crypto.randomUUID()};}
  await api('restore',pendingRestore);pendingRestore=null;await loadState();document.getElementById('history-status').textContent='Valores recuperados. La restauración quedó registrada.';
 }catch(e){if(e.status&&e.status!==502)pendingRestore=null;document.getElementById('history-status').textContent=e.message;}finally{button.disabled=false;}
}
let conflictReview=null;
async function reviewConflict(){
 if(hasEditor()){alert('Cierra el formulario actual antes de comparar los cambios. Tu borrador seguirá conservado.');return;}
 try{
  const latest=await api('state'),remote=normalizeState(latest.data),changes=Core.diffRecords(baseState,snapshot());
  conflictReview={latest,remote,changes,choices:[]};const list=document.getElementById('conflict-list');list.replaceChildren();
  for(const change of changes){const current=remote[change.kind].find(r=>Core.recordId(change.kind,r)===change.id)??null;let expected=change.before,actual=current;
   if(change.kind==='udas'&&change.before&&change.after&&change.before.costo===change.after.costo){expected={...expected};actual=actual&&{...actual};delete expected.costo;delete expected.costoOrigen;if(actual){delete actual.costo;delete actual.costoOrigen;}}
   const collided=!Core.equal(expected,actual);const card=document.createElement('article');card.className='history-entry';const h=document.createElement('h4');h.textContent=(change.kind==='udas'?'UDA ':'Gasto ')+change.id;card.append(h);
   const p=document.createElement('p');p.textContent=collided?'Este registro también cambió en el servidor. Por defecto se conserva la versión del servidor.':'Tu cambio se puede aplicar sin sobrescribir cambios ajenos.';card.append(p);
   renderDifference(card,current,change.after);const label=document.createElement('label');label.className='chk';const box=document.createElement('input');box.type='checkbox';box.checked=!collided;label.append(box,document.createTextNode('Conservar mi cambio en este registro'));card.append(label);list.append(card);conflictReview.choices.push(box);
  }
  document.getElementById('conflictModal').classList.add('open');editEpoch++;
 }catch(e){alert(e.message);}
}
function closeConflict(){document.getElementById('conflictModal').classList.remove('open');editEpoch++;}
async function applyConflictChoices(){
 if(!conflictReview)return;const {latest,remote,changes,choices}=conflictReview;const chosen=changes.filter((_,i)=>choices[i].checked);
 baseState=Core.clone(remote);const next=Core.applyChanges(remote,chosen);udas=next.udas;gastos=next.gastos;serverVersion=latest.version;pendingWrite=null;conflict=false;dirty=chosen.length>0;availableDraft=null;closeConflict();refreshViews();persistDraft();
 if(dirty)await saveData();else syncStatus('Se conservó la versión del servidor.');
}

document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeConflict();closeHistory();}});

let expenseConfirmationResolve=null;
function confirmExpenseDeletion(){
 document.getElementById('expenseConfirmModal').classList.add('open');editEpoch++;
 return new Promise(resolve=>{expenseConfirmationResolve=resolve;});
}
function finishExpenseConfirmation(confirmed){
 document.getElementById('expenseConfirmModal').classList.remove('open');editEpoch++;
 const resolve=expenseConfirmationResolve;expenseConfirmationResolve=null;resolve?.(confirmed);
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&expenseConfirmationResolve)finishExpenseConfirmation(false);});
