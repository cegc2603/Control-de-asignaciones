import test from 'node:test';
import assert from 'node:assert/strict';
import {pdfTextRows,saleCandidates,validateCaratulaFile} from '../public/document-tools.mjs';
import {readPdf} from '../public/pdf-import.mjs';
import {pdfFixture} from './pdf-fixture.mjs';
const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
test('PDF rows preserve distinct subtotal and tax-inclusive total across fragmented text',()=>{
 const rows=pdfTextRows([item('TOTAL CON IVA',10,100),item('$29,000.00',200,100.5),item('SUBTOTAL: $25,000.00',10,200),item('IVA 16%',10,150),item('$4,000.00',200,150)]);
 const candidates=saleCandidates([{sheet:'Página 1',data:rows}]);
 assert.equal(candidates.length,2);assert.equal(candidates.find(c=>c.basis==='net').amount,25000);assert.equal(candidates.find(c=>c.basis==='gross').amount,29000);
});
test('multiple monetary labels on a PDF line remain separate candidates',()=>{
 const candidates=saleCandidates([{sheet:'Página 1',data:pdfTextRows([item('SUBTOTAL $10,000.00 IVA $1,600.00 TOTAL CON IVA $11,600.00',0,10)])}]);
 assert.equal(candidates.find(c=>c.basis==='net').amount,10000);assert.equal(candidates.find(c=>c.basis==='gross').amount,11600);
});
test('caratula signatures reject renamed files instead of choosing a parser by extension only',()=>{
 const buffer=new TextEncoder().encode('not a PDF or workbook').buffer;
 for(const ext of ['xls','xlsx','pdf'])assert.throws(()=>validateCaratulaFile(buffer,ext));
 assert.equal(validateCaratulaFile(new TextEncoder().encode('%PDF-1.7').buffer,'pdf'),true);
});
test('the actual PDF reader extracts sale candidates and refuses documents without readable text',async()=>{
 const sheets=await readPdf(pdfFixture().buffer);
 const candidates=saleCandidates(sheets);
 assert.equal(candidates.find(c=>c.basis==='net').amount,25000);
 assert.equal(candidates.find(c=>c.basis==='gross').amount,29000);
 await assert.rejects(readPdf(pdfFixture(false).buffer),/no tiene texto legible/);
});
