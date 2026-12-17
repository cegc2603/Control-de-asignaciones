import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import * as C from '../public/core.mjs';import * as A from '../public/permissions.mjs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const row=C.normalizeUdaRecord({uda:'QA-CERT',sucursal:'QA',cr:'603',desc:'QA',region:'Sonora',estatus:'Por certificar',costo:0,venta:0});
test('certification visit dates are validated, persist as separate fields and need deadline editing rights',()=>{
 const updated={...row,fCertProg:'2026-11-20',fVisitaCert:'2026-11-21'};assert.equal(C.validateRecord('udas',updated),null);assert.equal(C.normalizeUdaRecord(updated).fCertProg,'2026-11-20');assert.equal(updated.fCert,undefined);
 for(const field of ['fCertProg','fVisitaCert']){assert.match(C.validateRecord('udas',{...row,[field]:'2026-02-30'}),/Fecha inválida/);assert.equal(A.canWriteField({role:'member',permissions:A.defaults()},field),false);assert.equal(A.canWriteField({role:'member',permissions:{...A.defaults(),'deadlines.edit':true}},field),true);}
});
test('main-view tag keeps the planned date and distinguishes an already performed visit',()=>{
 const ctx=vm.createContext({escapeText:s=>String(s),formatShort:s=>s});vm.runInContext(app.slice(app.indexOf('function certificationTag('),app.indexOf('function computePhases(')),ctx);
 assert.equal(ctx.certificationTag(row),'');const tag=ctx.certificationTag({...row,fCertProg:'2026-11-20',fVisitaCert:'2026-11-21'});assert.match(tag,/Cert\. programada 2026-11-20/);assert.match(tag,/realizada/);assert.match(tag,/completed/);
});
test('calendar centers on the selected assignment in the area left visible by the drawer',()=>{
 const classes=()=>({contains:()=>false,toggle(){}});const right={scrollWidth:10000,clientWidth:760,scrollLeft:0,scrollTop:0,getBoundingClientRect:()=>({left:520,right:1280})},left={scrollTop:0,clientHeight:500,getBoundingClientRect:()=>({top:100})},drawer={classList:{contains:()=>true},offsetWidth:620};
 const selected={dataset:{uda:'QA-CERT'},classList:classes(),closest:()=>true,getBoundingClientRect:()=>({top:800}),offsetHeight:60};let synced=false;
 const nodes={'view-gantt':{classList:classes()},'right-gantt':right,'left-list':left,drawer};
 const ctx=vm.createContext({window:{innerWidth:1280},document:{getElementById:id=>nodes[id],querySelectorAll:()=>[selected]},udas:[row],zoomMode:'wide',dayWidth:42,GANTT_START:new Date('2026-01-01T00:00:00Z'),computePhases:()=>({overallStart:new Date('2026-02-01T00:00:00Z'),overallEnd:new Date('2026-02-11T00:00:00Z')}),syncScroll:()=>{synced=true;}});
 vm.runInContext(app.slice(app.indexOf('function centerCalendarOnUda('),app.indexOf('function scrollToToday(')),ctx);ctx.centerCalendarOnUda(row.uda);
 assert.equal(right.scrollLeft,36*42-70);assert.equal(right.scrollTop,480);assert.equal(ctx.zoomMode,'wide');assert.equal(synced,true);
});
