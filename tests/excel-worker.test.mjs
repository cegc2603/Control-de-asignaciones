import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {saleCandidates,validateWorkbookZip,vatAmounts} from '../public/document-tools.mjs';
import {utils,write} from 'xlsx';

test('large worksheet parses in the deployed worker without spawning CSP-blocked Blob workers',async()=>{
 const bytes=readFileSync(new URL('./fixtures/caratula-large-xml.xlsx',import.meta.url));
 const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 validateWorkbookZip(data);
 let message;
 const self={postMessage:value=>{message=value;}};
 const context=vm.createContext({self,Blob,ArrayBuffer,Uint8Array,TextDecoder,TextEncoder,setTimeout,clearTimeout,Worker:class{constructor(){throw Error('Nested workers are blocked by CSP');}}});
 vm.runInContext(readFileSync(new URL('../public/excel-worker.js',import.meta.url),'utf8'),context);
 await self.onmessage({data});
 assert.equal(message.error,undefined);
 const subtotal=saleCandidates(message.sheets).find(c=>c.basis==='net');
 assert.equal(subtotal.amount,10000);
 assert.deepEqual(vatAmounts(subtotal.amount),{net:10000,vat:1600,total:11600});
});

test('legacy binary XLS keeps numeric sales and Spanish labels available for review',async()=>{
 const workbook=utils.book_new();utils.book_append_sheet(workbook,utils.aoa_to_sheet([['CARÁTULA'],['SUBTOTAL',25000],['IVA',4000],['TOTAL CON IVA',29000]]),'Resumen');
 const data=write(workbook,{type:'array',bookType:'biff8'});let message;
 const self={postMessage:value=>{message=value;}};
 const context=vm.createContext({self,Blob,ArrayBuffer,Uint8Array,TextDecoder,TextEncoder,setTimeout,clearTimeout,Worker:class{constructor(){throw Error('Nested worker');}}});
 vm.runInContext(readFileSync(new URL('../public/excel-worker.js',import.meta.url),'utf8'),context);
 await self.onmessage({data:{buffer:data,format:'xls'}});
 assert.equal(message.error,undefined);
 const candidates=saleCandidates(message.sheets);
 assert.equal(candidates.find(c=>c.basis==='net').amount,25000);
 assert.equal(candidates.find(c=>c.basis==='gross').amount,29000);
});
