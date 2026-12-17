import {copyFileSync,mkdirSync} from 'node:fs';
import {build} from 'esbuild';
import {resolve} from 'node:path';
mkdirSync('public/vendor',{recursive:true});
copyFileSync('node_modules/dompurify/dist/purify.min.js','public/vendor/purify.min.js');
console.log('BBVA static assets ready.');

copyFileSync('node_modules/read-excel-file/LICENSE','public/vendor/read-excel-file.LICENSE');
copyFileSync('node_modules/xlsx/LICENSE','public/vendor/xlsx.LICENSE');
copyFileSync('node_modules/pdfjs-dist/LICENSE','public/vendor/pdfjs.LICENSE');
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.min.mjs','public/vendor/pdf.min.mjs');
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs','public/vendor/pdf.worker.min.mjs');
// The outer, same-origin worker already isolates CPU work. Avoid nested Blob
// workers from the default unzipper, which our worker-src policy blocks.
await build({entryPoints:['scripts/excel-worker-entry.mjs'],outfile:'public/excel-worker.js',bundle:true,minify:true,format:'iife',platform:'browser',plugins:[{
 name:'excel-single-worker',setup(b){
  b.onResolve({filter:/^fflate$/},()=>({path:'sync-unzip',namespace:'excel'}));
  b.onLoad({filter:/.*/,namespace:'excel'},()=>({contents:`import {unzipSync} from ${JSON.stringify(resolve('node_modules/fflate/esm/browser.js'))};export {strFromU8} from ${JSON.stringify(resolve('node_modules/fflate/esm/browser.js'))};export function unzip(data,callback){let files;try{files=unzipSync(data);}catch(error){callback(error);return;}callback(null,files);}`,loader:'js',resolveDir:process.cwd()}));
 }
}]});
