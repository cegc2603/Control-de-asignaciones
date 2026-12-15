import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import * as Core from '../public/core.mjs';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function context(allowed){
 const fields={};const field=id=>fields[id]??={value:'',checked:false,focus(){},classList:{contains:()=>true,add(){},remove(){}}};
 Object.assign(field('new-code'),{value:'QA-CREATE-PLAZOS'});field('new-cr').value='0603';field('new-region').value='Sonora';field('new-fasig').value='2026-11-09';
 for(const stage of ['cert','exec','close','pay'])field('new-sla-'+stage+'-indefinite').checked=true;
 const ctx=vm.createContext({Core,document:{getElementById:field},udas:[],expandedRows:{},can:()=>allowed,normalizeUda:Core.normalizeUdaRecord,formatDateISO:()=> '2026-11-09',TODAY:new Date(),alert:message=>{throw Error(message);},saveData(){},renderAll(){},closeNewUdaModal(){},openDrawer(){},applyNewUdaDeadlinePermissions(){}});
 const start=source.indexOf('function createUda()');const end=source.indexOf('\n// ===',start);vm.runInContext(source.slice(start,end),ctx);
 return {ctx,field};
}
test('creation saves all four indefinite deadlines and those values remain editable after normalization',()=>{const {ctx}=context(true);ctx.createUda();assert.equal(ctx.udas.length,1);const row=Core.normalizeUdaRecord(ctx.udas[0]);for(const k of ['slaCert','slaExec','slaClose','slaPay'])assert.equal(row[k],0);assert.equal(Core.validateRecord('udas',{...row,slaExec:20}),null);});
test('creating a UDA does not bypass the separate permission to configure deadlines',()=>{const {ctx}=context(false);ctx.createUda();const row=ctx.udas[0];assert.deepEqual([row.slaCert,row.slaExec,row.slaClose,row.slaPay],[7,15,7,120]);});
test('opening a fresh creation form resets choices left by the previous UDA',()=>{const {ctx,field}=context(true);vm.runInContext(source.slice(source.indexOf('function openNewUdaModal()'),source.indexOf('function closeNewUdaModal()')),ctx);ctx.openNewUdaModal();for(const stage of ['cert','exec','close','pay'])assert.equal(field('new-sla-'+stage+'-indefinite').checked,false);});
test('new UDA preserves the entered CR, including leading zeros',()=>{const {ctx,field}=context(true);field('new-cr').value=' 00603 ';ctx.createUda();assert.equal(ctx.udas[0].cr,'00603');});
test('missing CR prevents creating a record instead of silently storing S/N',()=>{const {ctx,field}=context(true);field('new-cr').value='  ';let reported=false;field('new-cr').reportValidity=()=>{reported=true;};ctx.createUda();assert.equal(ctx.udas.length,0);assert.equal(reported,true);});
