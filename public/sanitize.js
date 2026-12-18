function escapeText(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
// Only known, narrowly constrained generated event handlers survive sanitization.
const safeHandler=/^(?:(?:event\.stopPropagation\(\);\s*)?(?:openDrawerByUda|reactivarUda|toggleExpand|selectGastoUda|setFilter|openChangePassModal|removeAppUser|switchMainView|focusProyeccionMonth|selectProyeccionRegion|setCompletadasFilter)\('[-\p{L}\p{N}_. ]{1,100}'\)|(?:event\.stopPropagation\(\);\s*)?(?:openDrawer|deleteGasto|removeVisita|openEditGastoModal|openGastoEvidenciasPreview)\(\d+\)|calToggleOverduePanel\(\)(?:;\s*openDrawer\((?:\d+|null)\))?)$/u;
DOMPurify.addHook('uponSanitizeAttribute',(_node,attr)=>{
 if(/^on/i.test(attr.attrName))attr.keepAttr=(['onclick','onmousedown'].includes(attr.attrName)&&safeHandler.test(attr.attrValue))||(['onchange','oninput'].includes(attr.attrName)&&/^drawerVisitas\[\d+\]\.[fhn]=this\.value$/.test(attr.attrValue));
});
const inner=Object.getOwnPropertyDescriptor(Element.prototype,'innerHTML');
const purifyOptions={ADD_ATTR:['onclick','onmousedown','onchange','oninput','target'],FORBID_TAGS:['svg','math','style','iframe','form'],FORBID_ATTR:['srcdoc']};
Object.defineProperty(Element.prototype,'innerHTML',{...inner,set(value){
 const tag=this.tagName.toLowerCase();
 if(['tbody','thead','tfoot','tr'].includes(tag)){
  const markup=tag==='tr'?'<table><tbody><tr>'+String(value)+'</tr></tbody></table>':'<table><'+tag+'>'+String(value)+'</'+tag+'></table>';
  const clean=DOMPurify.sanitize(markup,{...purifyOptions,RETURN_DOM:true});
  const section=clean.querySelector(tag);inner.set.call(this,section?inner.get.call(section):'');
 }else inner.set.call(this,DOMPurify.sanitize(String(value),purifyOptions));
}});
