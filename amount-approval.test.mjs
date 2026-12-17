import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as Core from '../public/core.mjs';
import * as Access from '../public/permissions.mjs';
import * as DocTools from '../public/document-tools.mjs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const row={uda:'QA-APPROVAL',sucursal:'QA',region:'Sonora',cr:'001',desc:'QA',estatus:'En obra',costo:0,venta:167940.41};
test('approval is a strict boolean with independent finance permissions',()=>{
 for(const value of [true,false])assert.equal(Core.validateRecord('udas',{...row,montoAprobado:value}),null);
 for(const value of ['true',1,null])assert.ok(Core.validateRecord('udas',{...row,montoAprobado:value}));
 assert.equal(Access.canWriteField({role:'member',permissions:{...Access.defaults(),'assignments.edit':true}},'montoAprobado'),false);
 assert.equal(Access.canWriteField({role:'member',permissions:{...Access.defaults(),'finance.edit':true}},'montoAprobado'),true);
 assert.equal(Access.canWriteField({role:'member',permissions:{...Access.defaults(),'excel.apply':true}},'montoAprobado',{excel:true}),false);
 const local={udas:[{...row,montoAprobado:true}],gastos:[]};
 assert.equal(Access.limitDraft({udas:[row],gastos:[]},local,{role:'member',permissions:Access.defaults()}).udas[0].montoAprobado,undefined);
});
test('expense summary shows gross sale and explicit approval and subtracts expenses from the gross sale',()=>{
 const nodes={};const doc={getElementById:id=>nodes[id]??=(id==='filterGastoCat'?{value:'ALL'}:{})};
 const ctx=vm.createContext({document:doc,udas:[row,{...row,uda:'QA-APPROVED',estatus:'Por certificar',montoAprobado:true}],gastos:[{id:1,uda:row.uda,monto:167640.86,cat:'Proveedor',concepto:'QA'}],DocTools,escapeText:s=>s,formatShort:s=>s});
 vm.runInContext(app.slice(app.indexOf('function renderGastosView()'),app.indexOf('function renderGastosView()')+app.slice(app.indexOf('function renderGastosView()')).indexOf('\nfunction ',10)),ctx);
 ctx.renderGastosView();const html=nodes['tbody-gastos-resumen'].innerHTML;
 assert.match(html,/194,810\.88/);assert.match(html,/27,170\.02/);assert.match(html,/sale-approved/);assert.match(html,/sale-pending/);assert.match(html,/Monto aprobado/);assert.match(html,/Pendiente de aprobación/);
 assert.equal(row.venta,167940.41);assert.equal(row.montoAprobado,undefined);
});
