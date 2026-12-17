const viewPermissions={gantt:'gantt.view',calendario:'gantt.view',completadas:'completed.view',canceladas:'cancelled.view',gastos:'expenses.view',proyecciones:'finance.view'};
const writePermissions=['assignments.create','assignments.edit','assignments.delete','deadlines.edit','documents.edit','visits.edit','finance.edit','expenses.create','expenses.delete','data.import','history.restore','links.add','links.delete','excel.apply','regions.manage'];
function can(key){return !!Access&&Access.allows(currentAccount,key);}
function hasAnyWrite(){return !!Access&&writePermissions.some(can);}
function isAdmin(){return currentAccount?.role==='admin';}
function isProviderAccount(){return !!(currentAccount&&currentAccount.role!=='admin'&&currentAccount.isProvider);}
let providerInitialLandingDone=false;
function permissionDenied(){alert('Tu cuenta no tiene permiso para esta acción. Contacta a César.');}
function applyNewUdaDeadlinePermissions(){
 const allowed=can('deadlines.edit');
 for(const stage of ['cert','exec','close','pay'])document.getElementById('new-sla-'+stage+'-indefinite').disabled=!allowed;
 document.getElementById('new-deadlines-access').textContent=allowed?'Las etapas sin marcar usarán los plazos habituales del sistema.':'Se requiere el permiso de editar plazos para cambiar estas opciones.';
}
let accountAccessSignature='',accessNeedsReload=false;
function acceptAccount(account){
 if(!account?.username||!Access)return false;
 const signature=JSON.stringify([account.username,account.role,account.enabled,!!account.isProvider,account.providerName||'',Access.effective(account)]),changed=accountAccessSignature!==signature;
 currentAccount={...currentAccount,...account};accountAccessSignature=signature;if(changed){accessNeedsReload=true;applyPermissionUI();}return changed;
}
function permissionForInput(input){
 const id=input.id||'';
 if(id.startsWith('doc-'))return 'links.add';if(id.startsWith('excel-')||id==='caratula-file')return 'excel.read';if(id.startsWith('chk-'))return 'documents.edit';if(input.closest('#visitas-list'))return 'visits.edit';
 const map={'edit-sucursal':'assignments.edit','edit-os':'assignments.edit','edit-direccion':'assignments.edit','edit-desc':'assignments.edit','edit-cr':'assignments.edit','edit-estatus':'assignments.edit','edit-tipo':'assignments.edit','edit-fichero':'assignments.edit','edit-folio':'assignments.edit','edit-prov':'assignments.edit','edit-encargado':'assignments.edit','edit-comentarios':'assignments.edit','edit-costo':'finance.edit','edit-venta':'finance.edit','edit-monto-aprobado':'finance.edit','edit-f-fact':'finance.edit','edit-f-pago':'finance.edit','edit-alcances':'deadlines.edit'};
 if(map[id])return map[id];if(id.startsWith('edit-cert-reagenda'))return can('visits.edit')?'visits.edit':'deadlines.edit';if(id.startsWith('edit-f-')||id.startsWith('edit-h-')||id.startsWith('edit-sla-'))return 'deadlines.edit';return null;
}
function applyDrawerPermissions(){
 if(!Access||!currentAccount)return;
 for(const input of document.querySelectorAll('#tab-fechas input,#tab-fechas select,#tab-fechas textarea')){
  const key=permissionForInput(input),allowed=!!key&&can(key);if(input.tagName==='SELECT'||input.type==='checkbox'||input.type==='file')input.disabled=!allowed;else input.readOnly=!allowed||(input.id==='edit-costo'&&udas[selectedUdaIndex]?.costoOrigen==='gastos');
 }
 if(typeof syncDeadlineControls==='function')syncDeadlineControls();
 for(const option of document.querySelectorAll('#edit-estatus option'))option.disabled=!can(Access.viewKey({estatus:option.value}));
 for(const b of document.querySelectorAll('[onclick="addVisita()"],[onclick^="removeVisita("]'))b.classList.toggle('hidden',!can('visits.edit'));
 const prov=isProviderAccount();
 document.querySelector('[onclick="saveDrawerChanges()"]').classList.toggle('hidden',prov||!['assignments.edit','deadlines.edit','documents.edit','visits.edit','finance.edit','links.add','links.delete','excel.apply'].some(can));
 document.querySelector('[onclick="deleteCurrentUda()"]').classList.toggle('hidden',prov||!can('assignments.delete'));
 for(const tabSel of ['tab-gastos-uda','tab-fotos-ia','tab-correos','tab-protocolo']){
  const tb=document.getElementById('btn-'+tabSel);
  if(tb){
   if(tabSel==='tab-gastos-uda')tb.classList.toggle('hidden',prov||!can('expenses.view'));
   else tb.classList.toggle('hidden',prov);
  }
 }
 for(const secId of ['work-expediente','work-finance','work-bitacora','work-plazos']){
  document.getElementById(secId)?.classList.toggle('hidden',prov);
 }
 if(typeof syncDrawerMapsBtn==='function')syncDrawerMapsBtn();
}
function applyPermissionUI(){
 if(!Access||!currentAccount)return;
 const prov=isProviderAccount();
 document.body.classList.toggle('is-provider-mode',prov);
 document.body.dataset.reactivate=String(!prov&&can('assignments.edit')&&can('gantt.view'));document.body.dataset.financeView=String(!prov&&can('finance.view'));document.body.dataset.expenseDelete=String(!prov&&can('expenses.delete'));document.body.dataset.visitsEdit=String(!prov&&can('visits.edit'));
 const badge=document.getElementById('permission-badge');badge.textContent=isAdmin()?'Administrador':prov?('Proveedor · '+(currentAccount.providerName||currentAccount.username)):hasAnyWrite()?'Acceso personalizado':'Solo lectura';badge.classList.remove('hidden');
 for(const [view,key] of Object.entries(viewPermissions)){
  const allowed=prov?(view==='calendario'||view==='gantt'):can(key);
  document.getElementById('nav-'+view)?.classList.toggle('hidden',!allowed);
 }
 document.getElementById('nav-manto')?.classList.toggle('hidden',prov);
 document.getElementById('nav-guia')?.classList.toggle('hidden',prov);
 for(const sBtn of document.querySelectorAll('[onclick="openSettings()"]'))sBtn.classList.toggle('hidden',prov);
 document.getElementById('btn-gantt-monthly')?.classList.toggle('hidden',prov||!can('finance.view'));
 document.querySelector('#view-gantt .foot-right .money')?.classList.toggle('hidden',prov||!can('finance.view'));
 document.getElementById('access-notice').classList.add('hidden');
 if(prov){
  const curActive=['calendario','gantt'].find(v=>document.getElementById('nav-'+v)?.classList.contains('active'));
  if(!providerInitialLandingDone){providerInitialLandingDone=true;mainViewOriginal('calendario');}
  else if(!curActive)mainViewOriginal('calendario');
 }else{
  const available=Object.keys(viewPermissions).filter(v=>can(viewPermissions[v]));
  const activeManto=document.getElementById('nav-manto')?.classList.contains('active');
  const activeGuia=document.getElementById('nav-guia')?.classList.contains('active');
  const active=activeManto?'manto':activeGuia?'guia':Object.keys(viewPermissions).find(v=>document.getElementById('nav-'+v)?.classList.contains('active'));
  if(!available.length){for(const v of Object.keys(viewPermissions))document.getElementById('view-'+v).classList.add('hidden');mainViewOriginal('manto');}
  else if(!active||(active!=='manto'&&active!=='guia'&&!available.includes(active)))mainViewOriginal(available[0]);
 }
 const buttons=[['openNewUdaModal()','assignments.create'],['openNewGastoModal()','expenses.create'],['openNewGastoForCurrentUda()','expenses.create'],['openHistory()','history.view'],['exportJSON()','data.export'],['downloadDraft()','data.export']];
 for(const [handler,key] of buttons)for(const button of document.querySelectorAll('[onclick="'+handler+'"]'))button.classList.toggle('hidden',!can(key));
 document.querySelector('[onclick="openNewUdaModal()"]').classList.toggle('hidden',!can('assignments.create')||!can('gantt.view'));
 const importInput=document.querySelector('input[onchange="importJSON(event)"]');importInput?.closest('label').classList.toggle('hidden',!can('data.import'));
 for(const id of ['globalSlaCert','globalSlaExec','globalSlaPay'])document.getElementById(id).disabled=!can('deadlines.edit');
 document.getElementById('new-user-section').classList.toggle('hidden',!isAdmin());
 document.getElementById('draft-banner').classList.toggle('hidden',!availableDraft||!hasAnyWrite());
 if(!hasAnyWrite()){document.getElementById('retry-save').classList.add('hidden');document.getElementById('conflict-review').classList.add('hidden');}
 document.querySelector('[onclick="switchDrawerTab(\'tab-gastos-uda\')"]')?.classList.toggle('hidden',!can('expenses.view'));
 document.getElementById('drawer-actions')?.classList.toggle('hidden',!can('assignments.delete'));
 if(typeof applyDocumentAccess==='function')applyDocumentAccess();
 applyDrawerPermissions();
 applyNewUdaDeadlinePermissions();
}
const mainViewOriginal=window.switchMainView;
window.switchMainView=function(view){if(isProviderAccount()){if(view!=='calendario'&&view!=='gantt')return permissionDenied();return mainViewOriginal(view);}if(view==='manto'||view==='guia')return mainViewOriginal(view);if(!can(viewPermissions[view]))return permissionDenied();return mainViewOriginal(view);};
for(const [name,key] of [['openNewUdaModal','assignments.create'],['createUda','assignments.create'],['deleteCurrentUda','assignments.delete'],['openNewGastoModal','expenses.create'],['openNewGastoForCurrentUda','expenses.create'],['saveNewGasto','expenses.create'],['deleteGasto','expenses.delete'],['addVisita','visits.edit'],['removeVisita','visits.edit'],['updateGlobalSLAs','deadlines.edit'],['openHistory','history.view'],['downloadDraft','data.export']]){
 const original=window[name];window[name]=function(...args){if(!can(key)||(key==='assignments.create'&&!can('gantt.view')))return permissionDenied();return original.apply(this,args);};
}
const reactivateOriginal=window.reactivarUda;window.reactivarUda=function(...args){if(!can('assignments.edit')||!can('gantt.view'))return permissionDenied();return reactivateOriginal(...args);};
const drawerOriginal=window.openDrawer;window.openDrawer=function(index){if(!Access?.canViewUda(currentAccount,udas[index]))return permissionDenied();const result=drawerOriginal(index);applyDrawerPermissions();return result;};
const visitsOriginal=window.renderVisitasEditor;window.renderVisitasEditor=function(...args){const result=visitsOriginal.apply(this,args);applyDrawerPermissions();return result;};
const costsOriginal=window.refreshCostEditor;window.refreshCostEditor=function(...args){const result=costsOriginal.apply(this,args);applyDrawerPermissions();return result;};
const saveDrawerOriginal=window.saveDrawerChanges;window.saveDrawerChanges=function(){if(!['assignments.edit','deadlines.edit','documents.edit','visits.edit','finance.edit','links.add','links.delete','excel.apply'].some(can))return permissionDenied();return saveDrawerOriginal();};
const filteredOriginal=window.getFilteredUdas;window.getFilteredUdas=function(){return filteredOriginal().filter(u=>Access?.canViewUda(currentAccount,u));};
function permissionEditor(initial,disabled=false){
 const root=document.createElement('div');root.className='permissions-editor';let value={...Object.fromEntries(Access.keys.map(k=>[k,false])),...initial};const inputs=new Map();
 if(!disabled){const preset=document.createElement('button');preset.type='button';preset.className='btn btn-line permission-preset';preset.textContent='Dejar en solo lectura';preset.onclick=()=>{value=Access.defaults();for(const [k,input] of inputs)input.checked=value[k];};root.append(preset);}
 for(const group of Access.groups){const fieldset=document.createElement('fieldset');fieldset.disabled=disabled;const legend=document.createElement('legend');legend.textContent=group.title;fieldset.append(legend);const list=document.createElement('div');list.className='permissions-grid';
  for(const [key,label] of group.items){const control=document.createElement('label');control.className='permission-item';const input=document.createElement('input');input.type='checkbox';input.checked=value[key];input.dataset.permission=key;input.addEventListener('change',()=>{value=Access.setPermission(value,key,input.checked);for(const [k,box] of inputs)box.checked=value[k];});inputs.set(key,input);control.append(input,document.createTextNode(label));list.append(control);}fieldset.append(list);root.append(fieldset);
 }
 const hint=document.createElement('p');hint.className='hint';hint.textContent='Los permisos relacionados se activan juntos. Ver documentos puede mostrar importes dentro de los archivos. Los permisos del enlace también dependen de Drive o del servidor de origen. Administrar usuarios y contraseñas ajenas sigue siendo exclusivo del administrador.';root.append(hint);
 root.readPermissions=()=>Object.fromEntries(Access.keys.map(k=>[k,inputs.get(k).checked]));return root;
}
let newUserEditor=null;
window.renderSettingsUsers=async function(){
 const list=document.getElementById('settings-user-list');if(list.getAttribute('aria-busy')==='true')return;list.setAttribute('aria-busy','true');
 if(typeof fillEncargados==='function')fillEncargados();
 try{userList=(await api('users')).users;list.replaceChildren();
  for(const user of userList){const card=document.createElement('article');card.className='account-card';const top=document.createElement('div');top.className='account-heading';const title=document.createElement('strong');title.textContent=user.u;const badge=document.createElement('span');
   const badgeTextOf=uObj=>uObj.role==='admin'?'Administrador principal':!uObj.enabled?'Acceso desactivado':uObj.isProvider?('Proveedor · '+uObj.providerName):writePermissions.some(k=>uObj.permissions[k])?'Personalizado':'Solo lectura';
   badge.className='pill '+(!user.enabled?'pill-gray':user.isProvider?'pill-amber':'pill-blue');badge.textContent=badgeTextOf(user);top.append(title,badge);card.append(top);
   const buttons=document.createElement('div');buttons.className='row-btns';const change=document.createElement('button');change.type='button';change.className='btn btn-line';change.textContent=user.u===getCurrentUser()?'Cambiar mi contraseña':'Cambiar contraseña';change.onclick=()=>openChangePassModal(user.u);buttons.append(change);
   if(isAdmin()&&user.role!=='admin'){const remove=document.createElement('button');remove.type='button';remove.className='btn btn-text-danger';remove.textContent='Quitar usuario';remove.onclick=()=>removeAppUser(user.u);buttons.append(remove);}
   if(isAdmin()){
    const details=document.createElement('details');details.className='account-permissions';const summary=document.createElement('summary');summary.textContent='Permisos y acceso';details.append(summary);
    const enabledLabel=document.createElement('label');enabledLabel.className='permission-item account-enabled';const enabled=document.createElement('input');enabled.type='checkbox';enabled.checked=user.enabled;enabled.disabled=user.role==='admin';enabledLabel.append(enabled,document.createTextNode('Puede iniciar sesión'));details.append(enabledLabel);

    let provChk=null,provInput=null;
    const editor=permissionEditor(user.permissions,user.role==='admin');
    if(user.role!=='admin'){
     const provBox=document.createElement('div');provBox.className='prov-bind-box';
     const provLbl=document.createElement('label');provLbl.className='permission-item';
     provChk=document.createElement('input');provChk.type='checkbox';provChk.checked=!!user.isProvider;
     const provSpan=document.createElement('span');provSpan.textContent='Cuenta de Proveedor / Técnico (solo ve sus servicios asignados)';
     provLbl.append(provChk,provSpan);
     const provWrap=document.createElement('div');provWrap.className='prov-bind-input'+(user.isProvider?'':' hidden');
     const pNameLbl=document.createElement('label');pNameLbl.textContent='Nombre del proveedor en UDAs';
     provInput=document.createElement('input');provInput.type='text';provInput.setAttribute('list','list-proveedores');provInput.placeholder='Ej. OLIVER MELENDREZ';provInput.value=user.providerName||'';
     provWrap.append(pNameLbl,provInput);
     provBox.append(provLbl,provWrap);
     details.append(provBox);
     editor.classList.toggle('hidden',!!user.isProvider);
     provChk.addEventListener('change',()=>{
      provWrap.classList.toggle('hidden',!provChk.checked);
      editor.classList.toggle('hidden',provChk.checked);
     });
    }

    details.append(editor);
    const status=document.createElement('p');status.className='permission-status';status.setAttribute('role','status');
    if(user.role==='admin')status.textContent='El administrador principal conserva todos los permisos y no puede desactivarse.';
    else{const save=document.createElement('button');save.type='button';save.className='btn btn-primary';save.textContent='Guardar permisos de '+user.u;save.onclick=async()=>{if(save.disabled)return;
     const isProv=!!provChk?.checked;const pName=(provInput?.value||'').trim();
     if(isProv&&!pName){status.textContent='Escribe el nombre del proveedor asignado antes de guardar.';provInput?.focus();return;}
     save.disabled=true;status.textContent='Guardando…';try{await api('user-permissions',{username:user.u,permissions:editor.readPermissions(),enabled:enabled.checked,version:user.version,isProvider:isProv,providerName:isProv?pName:''});status.textContent='Acceso actualizado en el servidor.';const updated=(await api('users')).users.find(u=>u.u===user.u);if(updated){user.version=updated.version;user.permissions=updated.permissions;user.enabled=updated.enabled;user.isProvider=updated.isProvider;user.providerName=updated.providerName;badge.className='pill '+(!updated.enabled?'pill-gray':updated.isProvider?'pill-amber':'pill-blue');badge.textContent=badgeTextOf(updated);}}catch(e){status.textContent=e.message;}finally{save.disabled=false;}};details.append(save);}
    details.append(status);card.append(details);
   }else{const note=document.createElement('p');note.className='hint';note.textContent=hasAnyWrite()?'Tus permisos son definidos por César.':'Tu cuenta puede consultar los módulos autorizados, sin modificar registros.';card.append(note);}
   card.append(buttons);list.append(card);
  }
  if(isAdmin()&&!newUserEditor){newUserEditor=permissionEditor(Access.defaults());document.getElementById('new-user-permissions').append(newUserEditor);}
  applyPermissionUI();
 }catch(e){list.textContent=e.message;}finally{list.removeAttribute('aria-busy');}
};
window.addNewAppUser=async function(){
 if(!isAdmin())return permissionDenied();const u=document.getElementById('new-user-name'),p=document.getElementById('new-user-pass'),isProv=!!document.getElementById('new-user-is-provider')?.checked,provIn=document.getElementById('new-user-provider-name'),button=document.querySelector('[onclick="addNewAppUser()"]'),status=document.getElementById('new-user-status');
 if(isProv&&!(provIn?.value||'').trim()){status.textContent='Escribe el nombre del proveedor para vincular sus asignaciones.';provIn?.focus();return;}
 if(button.disabled)return;button.disabled=true;status.textContent='Creando usuario…';
 try{await api('user-create',{username:u.value.trim().toLowerCase(),password:p.value,permissions:newUserEditor?.readPermissions()||Access.defaults(),enabled:document.getElementById('new-user-enabled').checked,isProvider:isProv,providerName:isProv?(provIn?.value||'').trim():''});u.value='';p.value='';if(provIn)provIn.value='';const pChk=document.getElementById('new-user-is-provider');if(pChk){pChk.checked=false;window.toggleNewUserProviderMode();}status.textContent=isProv?'Cuenta de proveedor creada y vinculada en el servidor.':'Usuario creado con los permisos seleccionados.';newUserEditor=null;document.getElementById('new-user-permissions').replaceChildren();await renderSettingsUsers();}catch(e){status.textContent=e.message;}finally{button.disabled=false;}
};
window.exportJSON=async function(){
 if(!can('data.export'))return permissionDenied();try{const result=await api('export'),blob=new Blob([JSON.stringify(result.data,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='respaldo_asignaciones_'+formatDateISO(TODAY)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}catch(e){alert(e.message);}
};

const origOpenSettingsGuard=window.openSettings;
window.openSettings=function(...args){
 if(isProviderAccount())return permissionDenied();
 if(typeof loadAdminDriveSettings==='function')loadAdminDriveSettings();
 return origOpenSettingsGuard.apply(this,args);
};
window.toggleNewUserProviderMode=function(){
 const chk=document.getElementById('new-user-is-provider');
 const wrap=document.getElementById('new-user-provider-wrap');
 const permsDet=document.getElementById('new-user-perms-details');
 const on=!!chk?.checked;
 if(wrap)wrap.classList.toggle('hidden',!on);
 if(permsDet)permsDet.classList.toggle('hidden',on);
};
