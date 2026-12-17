import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';import * as Core from '../public/core.mjs';
const source=readFileSync(new URL('../public/cloud.js',import.meta.url),'utf8');
function pollHarness(){
 let resolve;const wait=new Promise(r=>resolve=r);
 const context=vm.createContext({currentAccount:{username:'test'},dirty:false,saving:false,availableDraft:null,selectedUdaIndex:null,editEpoch:0,saveGeneration:0,serverVersion:1,baseState:{udas:[],gastos:[]},udas:[{uda:'A',desc:'Original'}],gastos:[],Core,hasEditor:()=>context.selectedUdaIndex!==null,api:async()=>{await wait;return {version:2,data:{udas:[{uda:'A',desc:'Remoto'}],gastos:[]}};},normalizeState:x=>x,refreshViews(){},syncStatus(){}});
 vm.runInContext(source.slice(source.indexOf('async function pollState('),source.indexOf('async function renderSettingsUsers(')),context);
 return {context,resolve};
}
test('a poll that finishes after an editor opens cannot replace the editing baseline',async()=>{const {context,resolve}=pollHarness();const pending=vm.runInContext('pollState()',context);context.selectedUdaIndex=0;resolve();await pending;assert.equal(context.udas[0].desc,'Original');assert.equal(context.serverVersion,1);});
test('opening and closing an editor while a poll is in flight still invalidates that poll',async()=>{const {context,resolve}=pollHarness();const pending=vm.runInContext('pollState()',context);context.editEpoch=2;resolve();await pending;assert.equal(context.udas[0].desc,'Original');});
test('a quiet poll updates the records and version normally',async()=>{const {context,resolve}=pollHarness();const pending=vm.runInContext('pollState()',context);resolve();await pending;assert.equal(context.udas[0].desc,'Remoto');assert.equal(context.serverVersion,2);});
test('acknowledging one save preserves newer local edits and unrelated remote records',()=>{
 const row=(uda,desc)=>({uda,desc,costo:0});
 const base={udas:[row('A','0'),row('B','0'),row('C','0')],gastos:[]};const sent=Core.clone(base);sent.udas[0].desc='Local A';const local=Core.clone(sent);local.udas[1].desc='Local B';const remote=Core.clone(sent);remote.udas[2].desc='Remoto C';
 const context=vm.createContext({Core,baseState:base,udas:local.udas,gastos:[],selectedUdaIndex:null,serverVersion:1,dirty:true,snapshot:()=>Core.clone({udas:context.udas,gastos:context.gastos}),normalizeState:Core.clone,refreshViews(){},refreshCostEditor(){},result:{version:2,data:remote},sent});
 vm.runInContext(source.slice(source.indexOf('function applyAcknowledgement('),source.indexOf('async function saveData('))+';applyAcknowledgement(result,sent);',context);
 assert.equal(context.udas.find(u=>u.uda==='B').desc,'Local B');assert.equal(context.udas.find(u=>u.uda==='C').desc,'Remoto C');assert.equal(context.dirty,true);
});
test('a failed network save retains the same request for a safe retry',async()=>{
 const row={uda:'A',sucursal:'Prueba',region:'TIJUANA',cr:'1',desc:'Original',estatus:'En obra',costo:0,venta:100};const base={udas:[row],gastos:[]},local=Core.clone(base);local.udas[0].desc='Cambio pendiente';const requests=[],drafts=[];let fail=true;
 const context=vm.createContext({Core:{...Core,validatePatch:p=>Core.validatePatch(Core.clone(p))},baseState:base,udas:local.udas,gastos:[],pendingWrite:null,dirty:false,saving:false,conflict:false,availableDraft:null,saveGeneration:0,serverVersion:1,selectedUdaIndex:null,crypto:globalThis.crypto,currentAccount:{username:'test'},getCurrentUser:()=> 'test',updateNavCounters(){},syncStatus(){},refreshViews(){},refreshCostEditor(){},normalizeState:Core.clone,snapshot:()=>Core.clone({udas:context.udas,gastos:context.gastos}),persistDraft(){drafts.push(context.pendingWrite&&Core.clone(context.pendingWrite));},api:async(action,payload)=>{requests.push(Core.clone(payload));if(fail)throw new Error('Offline');return {version:2,data:Core.applyChanges(base,payload.changes)};}});
 vm.runInContext(source.slice(source.indexOf('function applyAcknowledgement('),source.indexOf('async function pollState(')),context);
 assert.equal(await vm.runInContext('saveData()',context),false);const id=context.pendingWrite.payload.requestId;assert.equal(context.dirty,true);assert.ok(drafts.some(d=>d?.payload.requestId===id));fail=false;
 assert.equal(await vm.runInContext('saveData()',context),true);assert.equal(requests[1].requestId,id);assert.equal(context.pendingWrite,null);assert.equal(context.dirty,false);
});

test('permission changes refresh filtered records even when the data version is unchanged',async()=>{const {context,resolve}=pollHarness();context.serverVersion=2;context.accessNeedsReload=true;const pending=vm.runInContext('pollState()',context);resolve();await pending;assert.equal(context.udas[0].desc,'Remoto');assert.equal(context.accessNeedsReload,false);});

test('acknowledging the drawer own save advances its baseline and stops the save loop',()=>{
 const before={uda:'A',desc:'Original',costo:0},after={...before,desc:'Saved'};const context=vm.createContext({Core,drawerSaving:true,baseState:{udas:[before],gastos:[]},udas:[after],gastos:[],selectedUdaIndex:0,serverVersion:1,dirty:true,snapshot:()=>({udas:[after],gastos:[]}),normalizeState:Core.clone,refreshViews(){},refreshCostEditor(){},result:{version:2,data:{udas:[after],gastos:[]}},sent:{udas:[after],gastos:[]}});
 vm.runInContext(source.slice(source.indexOf('function applyAcknowledgement('),source.indexOf('async function saveData('))+';applyAcknowledgement(result,sent);',context);assert.equal(context.dirty,false);assert.equal(context.baseState.udas[0].desc,'Saved');
});


test('a retried record write advances the baseline even if the drawer did not initiate the retry',()=>{
 const before={uda:'A',desc:'Original',costo:0},after={...before,desc:'Saved'};const context=vm.createContext({Core,drawerSaving:false,pendingWrite:{action:'patch',payload:{changes:[{kind:'udas',id:'A'}]}},baseState:{udas:[before],gastos:[]},udas:[after],gastos:[],selectedUdaIndex:0,serverVersion:1,dirty:true,snapshot:()=>({udas:[after],gastos:[]}),normalizeState:Core.clone,refreshViews(){},refreshCostEditor(){},result:{version:2,data:{udas:[after],gastos:[]}},sent:{udas:[after],gastos:[]}});
 vm.runInContext(source.slice(source.indexOf('function applyAcknowledgement('),source.indexOf('async function saveData('))+';applyAcknowledgement(result,sent);',context);assert.equal(context.dirty,false);assert.equal(context.baseState.udas[0].desc,'Saved');
});
