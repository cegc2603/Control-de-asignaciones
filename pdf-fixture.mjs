// Minimal synthetic document: no customer information, images or actions.
export function pdfFixture(text=true){
 const stream=text?'BT /F1 12 Tf 50 750 Td (CARATULA QA) Tj 0 -30 Td (SUBTOTAL: $25,000.00) Tj 0 -30 Td (IVA 16%: $4,000.00) Tj 0 -30 Td (TOTAL CON IVA: $29,000.00) Tj ET':'';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
 let doc='%PDF-1.4\n';const offsets=[0];
 objects.forEach((object,i)=>{offsets.push(doc.length);doc+=`${i+1} 0 obj\n${object}\nendobj\n`;});
 const start=doc.length;doc+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
 return new TextEncoder().encode(doc);
}
