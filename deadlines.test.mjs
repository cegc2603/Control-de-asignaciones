import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
function model(){const fields={'globalSlaCert':{value:7},'globalSlaExec':{value:15}};const ctx=vm.createContext({document:{getElementById:id=>fields[id]},TODAY:new Date('2026-11-09T00:00:00Z'),ESTATUS_CANCEL:['Cancelada'],ESTATUS_DONE:['Por cobrar','Pagada']});vm.runInContext(app.slice(app.indexOf('function parseDate('),app.indexOf('// ============================================================================',app.indexOf('function computePhases('))),ctx);return ctx;}
test('indefinite certification, work, and close remove overdue indicators while dates stay visible',()=>{
 const ctx=model();const base={estatus:'Por certificar',fAsig:'2026-01-01',slaCert:0,slaExec:0,slaClose:0,slaPay:0};
 for(const row of [base,{...base,fCert:'2026-01-02',fIni:'2026-01-03',fLim:'2026-01-04',estatus:'En obra'},{...base,fCert:'2026-01-02',fIni:'2026-01-03',fFin:'2026-01-04',estatus:'En cierre'}]){
  const result=ctx.computePhases(row);assert.equal(result.isLate,false);assert.equal(result.tone,'');assert.match(result.note,/sin plazo definido/);assert.ok(result.overallEnd instanceof Date||result.overallEnd.toISOString());
 }
 const defined=ctx.computePhases({...base,slaCert:7});assert.equal(defined.isLate,true);assert.match(defined.note,/vencida/);
});
test('indefinite payment never invents an estimated payment date',()=>{
 const result=model().computePhases({estatus:'Por cobrar',fAsig:'2026-01-01',fCert:'2026-01-02',fIni:'2026-01-03',fFin:'2026-01-04',fFact:'2026-01-05',slaPay:0});
 assert.equal(result.note,'Pago sin plazo definido');const payment=result.phases.find(p=>p.cls.startsWith('p-pay'));assert.equal(payment.status,'Sin plazo definido');assert.equal(payment.cls.includes('est'),false);
});
test('editing work duration immediately recalculates commitment and indefinite clears it',()=>{
 const fields={'edit-f-asig':{value:'2026-11-01'},'edit-f-ini':{value:'2026-11-02'},'edit-f-lim':{value:'2026-11-03'},'hint-cert-limit':{textContent:''}};
 const ctx=vm.createContext({document:{getElementById:id=>fields[id]},readDrawerDeadline:key=>key==='exec'?ctx.days:7,days:20});
 vm.runInContext(app.slice(app.indexOf('function parseDate('),app.indexOf('function computePhases('))+app.slice(app.indexOf('function recalcDatesInDrawer('),app.indexOf('async function saveDrawerChanges(')),ctx);
 ctx.recalcDatesInDrawer(true);assert.equal(fields['edit-f-lim'].value,'2026-11-22');ctx.days=0;ctx.recalcDatesInDrawer(true);assert.equal(fields['edit-f-lim'].value,'');ctx.days=10;ctx.recalcDatesInDrawer(true);assert.equal(fields['edit-f-lim'].value,'2026-11-12');
});
