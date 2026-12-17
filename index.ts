import * as Access from './permissions.mjs';
import {validateState,validateRecord,validatePatch,normalizeUdaRecord} from './core.mjs';
import { createClient } from 'npm:@supabase/supabase-js@2';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {auth:{persistSession:false}});
const enc = new TextEncoder();
const hex = (a: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(a)).map(x=>x.toString(16).padStart(2,'0')).join('');
const sha = async (s:string) => hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
async function hash(password:string,salt:string,iterations:number) {
 const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(salt.match(/../g)!.map(x=>parseInt(x,16))),iterations},key,256));
}
async function rpc(action:string,payload:unknown={},tokenHash='') {
 const {data,error}=await db.rpc('bbva_api',{p_action:action,p_payload:payload,p_token_hash:tokenHash});
 if(error){console.error('BBVA database operation failed',action,error.code);throw new Error('No fue posible acceder a la base de datos.');}
 return data;
}
Deno.serve(async req=>{
 const reply=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 if(req.method!=='POST')return reply({error:'Método no permitido.'},405);
 try {
  const raw=await req.text();if(raw.length>3500000)return reply({error:'El respaldo excede 3.5 MB.'},413);
  const {action,payload={},session=''}=JSON.parse(raw);
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return reply({error:'Solicitud inválida.'},400);
  if(typeof session!=='string'||session.length>100)return reply({error:'Sesión inválida.'},401);
  const tokenHash=await sha(session);
  if(action==='login'){
   const username=String(payload.username||'').toLowerCase().trim();const password=payload.password;
   if(!/^[a-z0-9_.-]{2,40}$/.test(username)||typeof password!=='string'||password.length>256)return reply({error:'Usuario o contraseña incorrectos.'},401);
   const acc=await rpc('credentials',{username});if(acc.error)return reply({error:acc.error},acc.status);
   const computed=await hash(password,acc.salt||'00000000000000000000000000000000',acc.iterations||150000);
   let different=computed.length!==(acc.hash||'').length?1:0;
   for(let i=0;i<computed.length;i++)different|=computed.charCodeAt(i)^(acc.hash||'').charCodeAt(i);
   if(!acc.username||different)return reply({error:'Usuario o contraseña incorrectos.'},401);
   const token=hex(crypto.getRandomValues(new Uint8Array(32)));
   if(acc.enabled===false)return reply({error:'Tu cuenta está desactivada. Contacta a César.'},403);
   const created=await rpc('session-create',{username},await sha(token));if(created.error)return reply({error:created.error},created.status);
   const account=await rpc('session',{},await sha(token));if(account.error)return reply({error:account.error},account.status);
   return reply({...account,session:token});
  }
  if(!['session','logout','state','save','users','password','user-create','user-delete','patch','history','history-detail','restore','import','export','user-permissions','regions','region-add'].includes(action))return reply({error:'Acción no disponible.'},404);
  if(action==='save'||action==='import'){
   if(!Number.isSafeInteger(payload.version)||payload.version<1)return reply({error:'Versión inválida.'},400);
   const error=validateState(payload.data);if(error)return reply({error},400);
  }
  if(action==='patch'){const error=validatePatch(payload);if(error)return reply({error},400);}
  if(['restore','import'].includes(action)&&!/^\w{8}-\w{4}-4\w{3}-[89ab]\w{3}-\w{12}$/i.test(payload.requestId||''))return reply({error:'Identificador de solicitud inválido.'},400);
  if(action==='history'&&payload.before!==undefined&&(!Number.isSafeInteger(payload.before)||payload.before<=0))return reply({error:'Paginación inválida.'},400);
  if(action==='history-detail'&&(!Number.isSafeInteger(payload.id)||payload.id<=0))return reply({error:'Versión de historial inválida.'},400);
  if(action==='restore'){
   if(!Number.isSafeInteger(payload.historyId)||payload.historyId<=0||!Number.isSafeInteger(payload.version)||payload.version<=0)return reply({error:'Restauración inválida.'},400);
   const detail=await rpc('history-detail',{id:payload.historyId},tokenHash);if(detail.error)return reply({error:detail.error},detail.status);
   for(const c of detail.changes)if(c.before!==null){const error=validateRecord(c.kind,c.before);if(error)return reply({error:'La versión anterior necesita revisión: '+error},400);}
  }
  let args=payload;
  if(action==='patch')args={...payload,changes:payload.changes.map((c:any)=>({...c,after:c.kind==='udas'&&c.after!==null?normalizeUdaRecord(c.after):c.after}))};
  if(action==='save'||action==='import')args={...payload,data:{udas:payload.data.udas.map(normalizeUdaRecord),gastos:payload.data.gastos}};
  if(action==='user-permissions'){
   if(!/^[a-z0-9_.-]{2,40}$/.test(payload.username||'')||!Number.isSafeInteger(payload.version)||payload.version<1||typeof payload.enabled!=='boolean')return reply({error:'Revisa el usuario y el estado de acceso.'},400);
   const error=Access.validatePermissions(payload.permissions);if(error)return reply({error},400);
  }
  if(action==='password'||action==='user-create'){
   const user=await rpc('session',{},tokenHash);if(user.error)return reply({error:user.error},user.status);
   const username=String(payload.username||'').toLowerCase().trim();
   if(!/^[a-z0-9_.-]{2,40}$/.test(username)||typeof payload.password!=='string'||payload.password.length<8||payload.password.length>256)return reply({error:'Usa un usuario válido y una contraseña de 8 a 256 caracteres.'},400);
   const salt=hex(crypto.getRandomValues(new Uint8Array(16)));const iterations=150000;
   args={username,salt,iterations,hash:await hash(payload.password,salt,iterations)};
   if(action==='user-create'){
    const permissions=payload.permissions??Access.defaults(),enabled=payload.enabled??true,error=Access.validatePermissions(permissions);
    if(error||typeof enabled!=='boolean')return reply({error:error||'Estado de acceso inválido.'},400);
    args={...args,permissions,enabled};
   }
  }
  const data=await rpc(action,args,tokenHash);
  if(data.error)return reply({error:data.error,account:data.account},data.status||400);
  if(data.data&&data.account)data.data=Access.filterState(data.data,data.account);
  if(action==='history'){
   const rawEntries=data.entries,account=data.account;
   data.nextCursor=rawEntries.length===30?rawEntries.at(-1).id:null;
   data.entries=rawEntries.flatMap(({changes,...entry}:any)=>{
    const visible=Access.filterChanges(changes,account,data.context);
    if(!visible.length&&account.role!=='admin')return [];
    return [{...entry,count:visible.length,records:visible.map((c:any)=>({kind:c.kind,id:c.id,action:c.before===null?'creado':c.after===null?'eliminado':'modificado'}))}];
   });
  }
  if(action==='history-detail'){
   data.changes=Access.filterChanges(data.changes,data.account,data.context);
   if(!data.changes.length&&data.account.role!=='admin')return reply({error:'Cambio no disponible para esta cuenta.'},404);
  }
  delete data.context;
  return reply(data);
 } catch {return reply({error:'No se pudo completar la operación. Intenta nuevamente.'},500);}
});
