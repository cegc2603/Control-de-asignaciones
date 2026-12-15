-- Approval is explicit, independent of work status, and requires finance.edit. No records are rewritten.
CREATE OR REPLACE FUNCTION bbva_control.field_permission(k text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select case when k in ('uda','sucursal','cr','desc','region','estatus','prov','encargado','tipo','fichero','folio','comentarios') then 'assignments.edit' when k in ('fAsig','fCertProg','fVisitaCert','fCert','fCot','fIni','fLim','fFin','alcancesPend','slaCert','slaExec','slaClose','slaPay') then 'deadlines.edit' when k in ('accesos','cert','caratula','actaIni','actaEnt','ppt','vobo') then 'documents.edit' when k='documentos' then 'documents.edit' when k='visitas' then 'visits.edit' when k in ('costo','venta','montoAprobado','fFact','fPago','cobro') then 'finance.edit' else null end
$function$
;
CREATE OR REPLACE FUNCTION public.bbva_api_v3(p_action text, p_payload jsonb DEFAULT '{}'::jsonb, p_token_hash text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u bbva_control.users; target bbva_control.users; p jsonb;account jsonb;result jsonb;denied jsonb;c jsonb;b jsonb;a jsonb;actual jsonb;corrected jsonb='[]';k text;required text;s bbva_control.state;h bbva_control.history;inverse jsonb='[]';temp jsonb;target_name text;
begin
 if p_action='credentials' then return public.bbva_api_v2(p_action,p_payload,p_token_hash);end if;
 if p_action='session-create' then
  if not exists(select 1 from bbva_control.users where username=p_payload->>'username' and enabled) then return jsonb_build_object('error','La cuenta no tiene acceso activo.','status',403);end if;
  return public.bbva_api_v2(p_action,p_payload,p_token_hash);
 end if;
 select a.* into u from bbva_control.sessions x join bbva_control.users a using(username) where x.token_hash=p_token_hash and x.expires_at>now() and a.enabled;
 if u.username is null then return jsonb_build_object('error','Inicia sesión para continuar.','status',401);end if;
 p=bbva_control.effective_permissions(u.role,u.permissions);
 account=jsonb_build_object('username',u.username,'role',u.role,'permissions',p,'enabled',u.enabled,'permissionsVersion',u.permissions_version);
 denied=jsonb_build_object('error','Tu cuenta no tiene permiso para esta acción. Contacta a César.','status',403,'account',account);
 if p_action='session' then return account;end if;
 if p_action='users' then
  select jsonb_agg(jsonb_build_object('u',a.username,'role',a.role,'permissions',bbva_control.effective_permissions(a.role,a.permissions),'enabled',a.enabled,'version',a.permissions_version,'updatedAt',a.permissions_updated_at,'updatedBy',a.permissions_updated_by) order by a.username) into result from bbva_control.users a where u.role='admin' or a.username=u.username;
  return jsonb_build_object('users',coalesce(result,'[]'),'account',account);
 end if;
 if p_action in ('user-create','user-delete','user-permissions') then
  if u.role<>'admin' then return denied;end if;
  target_name=p_payload->>'username';
  select * into target from bbva_control.users where username=target_name for update;
  if p_action<>'user-create' and not found then return jsonb_build_object('error','Usuario no encontrado.','status',404,'account',account);end if;
  if p_action<>'user-create' and target.role='admin' then return jsonb_build_object('error','El administrador principal conserva acceso completo y no se puede desactivar.','status',403,'account',account);end if;
  if p_action in ('user-create','user-permissions') then
   if not bbva_control.valid_permissions(p_payload->'permissions') or jsonb_typeof(p_payload->'enabled') is distinct from 'boolean' then return jsonb_build_object('error','Revisa el checklist y sus permisos relacionados.','status',400,'account',account);end if;
  end if;
  if p_action='user-permissions' then
   if target.permissions_version is distinct from (p_payload->>'version')::bigint then return jsonb_build_object('error','Los permisos cambiaron en otra ventana. Actualiza la lista antes de guardar.','status',409,'account',account);end if;
   update bbva_control.users set permissions=p_payload->'permissions',enabled=(p_payload->>'enabled')::boolean,permissions_version=permissions_version+1,permissions_updated_at=now(),permissions_updated_by=u.username where username=target_name;
   if not (p_payload->>'enabled')::boolean then delete from bbva_control.sessions where username=target_name;end if;
   result=jsonb_build_object('ok',true);
  else
   result=public.bbva_api_v2(p_action,p_payload,p_token_hash);
   if result ? 'error' then return result||jsonb_build_object('account',account);end if;
   if p_action='user-create' then update bbva_control.users set permissions=p_payload->'permissions',enabled=(p_payload->>'enabled')::boolean,permissions_updated_by=u.username where username=target_name;end if;
  end if;
  select jsonb_build_object('permissions',permissions,'enabled',enabled) into temp from bbva_control.users where username=target_name;
  insert into bbva_control.access_history(actor,target,operation,before_access,after_access) values(u.username,target_name,p_action,case when target.username is null then null else jsonb_build_object('permissions',target.permissions,'enabled',target.enabled) end,temp);
  return result||jsonb_build_object('account',account);
 end if;
 if p_action='patch' then
  for c in select value from jsonb_array_elements(p_payload->'changes') loop
   b=c->'before';a=c->'after';
   if c->>'kind'='udas' then
    if (b<>'null'::jsonb and not bbva_control.can_view(p,b)) or (a<>'null'::jsonb and not bbva_control.can_view(p,a)) then return denied;end if;
    if b='null'::jsonb then
     if not(p->>'assignments.create')::boolean then return denied;end if;
     if not(p->>'finance.edit')::boolean and (coalesce((a->>'costo')::numeric,0)<>0 or coalesce((a->>'venta')::numeric,0)<>0 or coalesce(a->>'fFact','')<>'' or coalesce(a->>'fPago','')<>'' or coalesce((a->>'montoAprobado')::boolean,false)) then return denied;end if;
     if not(p->>'documents.edit')::boolean then for k in select unnest(array['accesos','cert','caratula','actaIni','actaEnt','ppt','vobo']) loop if coalesce((a->>k)::boolean,false) then return denied;end if;end loop;end if;
     if not(p->>'visits.edit')::boolean and jsonb_array_length(coalesce(a->'visitas','[]'))>0 then return denied;end if;
     if not(p->>'deadlines.edit')::boolean then
      for k in select unnest(array['fCertProg','fVisitaCert','fCert','fCot','fIni','fLim','fFin']) loop if coalesce(a->>k,'')<>'' then return denied;end if;end loop;
      if coalesce((a->>'slaCert')::integer,7)<>7 or coalesce((a->>'slaExec')::integer,15)<>15 or coalesce((a->>'slaClose')::integer,7)<>7 or coalesce((a->>'slaPay')::integer,120)<>120 or coalesce((a->>'alcancesPend')::boolean,false) then return denied;end if;
     end if;
    elsif a='null'::jsonb then
     if not(p->>'assignments.delete')::boolean then return denied;end if; if not bbva_control.can_change_links(p,b->'documentos','[]'::jsonb) then return denied;end if;
     if exists(select 1 from bbva_control.state,jsonb_array_elements(data->'gastos') g where g->>'uda'=b->>'uda') and not(p->>'expenses.delete')::boolean then return denied;end if;
    else
     if not((p->>'assignments.edit')::boolean or (p->>'deadlines.edit')::boolean or (p->>'documents.edit')::boolean or (p->>'visits.edit')::boolean or (p->>'finance.edit')::boolean or (p->>'links.add')::boolean or (p->>'links.delete')::boolean or (p->>'excel.apply')::boolean) then return denied;end if;
     for k in select jsonb_object_keys(b) union select jsonb_object_keys(a) loop
      if b->k is distinct from a->k and k<>'costoOrigen' then
       if k='documentos' then if not bbva_control.can_change_links(p,b->'documentos',a->'documentos') then return denied;end if;
       elsif k='venta' and p_payload->>'source'='excel' and (p->>'excel.apply')::boolean then null;
       else required=bbva_control.field_permission(k);if required is null or not coalesce((p->>required)::boolean,false) then return denied;end if;end if;
      end if;
     end loop;
     select value into actual from bbva_control.state,jsonb_array_elements(data->'udas') where value->>'uda'=c->>'id';
     if not(p->>'documents.view')::boolean and actual is not null then
      if jsonb_array_length(coalesce(b->'documentos','[]'))>0 or jsonb_array_length(coalesce(a->'documentos','[]'))>0 then return denied;end if;
      if actual ? 'documentos' then b=b||jsonb_build_object('documentos',actual->'documentos');a=a||jsonb_build_object('documentos',actual->'documentos');else b=b-'documentos';a=a-'documentos';end if;
     end if;
     if not(p->>'finance.view')::boolean and actual is not null then
      if coalesce((b->>'costo')::numeric,0)<>0 or coalesce((b->>'venta')::numeric,0)<>0 or coalesce((a->>'costo')::numeric,0)<>0 or coalesce((a->>'venta')::numeric,0)<>0 then return denied;end if;
      b=b||jsonb_build_object('costo',actual->'costo','venta',actual->'venta');a=a||jsonb_build_object('costo',actual->'costo','venta',actual->'venta');
     end if;
    end if;
   else
    if not(p->>'expenses.view')::boolean then return denied;end if;
    select value into actual from bbva_control.state,jsonb_array_elements(data->'udas') where value->>'uda'=coalesce(a->>'uda',b->>'uda');
    if not bbva_control.can_view(p,actual) then return denied;end if;
    if b='null'::jsonb then if not(p->>'expenses.create')::boolean then return denied;end if;
    elsif a='null'::jsonb then if not(p->>'expenses.delete')::boolean then return denied;end if;
    elsif u.role<>'admin' then return denied;end if;
   end if;
   corrected=corrected||jsonb_build_array(c||jsonb_build_object('before',b,'after',a));
  end loop;
  if exists(select 1 from bbva_control.requests where id=(p_payload->>'requestId')::uuid and actor=u.username and coalesce(client_payload,payload)=p_payload) then
   select * into s from bbva_control.state where id;result=jsonb_build_object('version',s.version,'data',s.data,'replayed',true);
  else
   result=public.bbva_api_v2('patch',p_payload||jsonb_build_object('changes',corrected),p_token_hash);
   if not result ? 'error' then update bbva_control.requests set client_payload=p_payload where id=(p_payload->>'requestId')::uuid and actor=u.username;end if;
  end if;
 elsif p_action in ('history','history-detail') then
  if not(p->>'history.view')::boolean then return denied;end if;
  if p_action='history' then
   select jsonb_agg(to_jsonb(t) order by t.id desc) into result from (select id,version,actor,created_at,operation,changes from bbva_control.history where id<coalesce((p_payload->>'before')::bigint,9223372036854775807) order by id desc limit 30) t;
   result=jsonb_build_object('entries',coalesce(result,'[]'));
  else result=public.bbva_api_v2('history-detail',p_payload,p_token_hash);end if;
  select data into temp from bbva_control.state where id;
  result=result||jsonb_build_object('context',temp);
 elsif p_action='export' then
  if not(p->>'data.export')::boolean then return denied;end if;
  result=public.bbva_api_v2('state','{}',p_token_hash);
 elsif p_action='save' then
  if u.role<>'admin' then return jsonb_build_object('error','Recarga el panel para utilizar el guardado con permisos actualizados.','status',403,'account',account);end if;
  result=public.bbva_api_v2('save',p_payload,p_token_hash);
 elsif p_action='import' then
  if not(p->>'data.import')::boolean then return denied;end if;
  -- Delegated imports use the existing transaction implementation without granting administrator role.
  select * into s from bbva_control.state where id for update;
  if exists(select 1 from bbva_control.requests where id=(p_payload->>'requestId')::uuid and actor=u.username and coalesce(client_payload,payload)=p_payload) then result=jsonb_build_object('version',s.version,'data',s.data,'replayed',true);
  elsif s.version<>(p_payload->>'version')::bigint then result=jsonb_build_object('error','Hay cambios nuevos. Revisa el respaldo antes de restaurar.','status',409);
  else
   corrected='[]';
   for k in select unnest(array['udas','gastos']) loop
    for c in select value from jsonb_array_elements(s.data->k) union select value from jsonb_array_elements(p_payload->'data'->k) loop
     select value into b from jsonb_array_elements(s.data->k) where case when k='udas' then value->>'uda'=c->>'uda' else value->>'id'=c->>'id' end;
     select value into a from jsonb_array_elements(p_payload->'data'->k) where case when k='udas' then value->>'uda'=c->>'uda' else value->>'id'=c->>'id' end;
     if b is distinct from a and not exists(select 1 from jsonb_array_elements(corrected) x where x->>'kind'=k and x->>'id'=case when k='udas' then c->>'uda' else c->>'id' end) then corrected=corrected||jsonb_build_array(jsonb_build_object('kind',k,'id',case when k='udas' then c->>'uda' else c->>'id' end,'before',coalesce(b,'null'::jsonb),'after',coalesce(a,'null'::jsonb)));end if;
    end loop;
   end loop;
   result=bbva_control.patch(u.username,jsonb_build_object('requestId',p_payload->>'requestId','changes',corrected,'source','import'),'import');
   if not result ? 'error' then update bbva_control.requests set client_payload=p_payload where id=(p_payload->>'requestId')::uuid and actor=u.username;end if;
  end if;
 elsif p_action='restore' then
  if not(p->>'history.restore')::boolean then return denied;end if;
  select * into s from bbva_control.state where id for update;
  if exists(select 1 from bbva_control.requests where id=(p_payload->>'requestId')::uuid and actor=u.username and payload->>'historyId'=p_payload->>'historyId') then result=jsonb_build_object('version',s.version,'data',s.data,'replayed',true);
  elsif s.version<>(p_payload->>'version')::bigint then result=jsonb_build_object('error','Hay cambios nuevos. Actualiza el historial antes de restaurar.','status',409);
  else
   select * into h from bbva_control.history where id=(p_payload->>'historyId')::bigint;
   if not found or jsonb_array_length(h.changes)=0 then return jsonb_build_object('error','Esta versión antigua requiere un respaldo revisado.','status',400,'account',account);end if;
   for c in select value from jsonb_array_elements(h.changes) loop
    select value into actual from jsonb_array_elements(s.data->(c->>'kind')) where case when c->>'kind'='udas' then value->>'uda' else value->>'id' end=c->>'id';
    inverse=inverse||jsonb_build_array(jsonb_build_object('kind',c->>'kind','id',c->>'id','before',coalesce(actual,'null'::jsonb),'after',c->'before'));
   end loop;
   result=bbva_control.patch(u.username,jsonb_build_object('requestId',p_payload->>'requestId','changes',inverse,'historyId',p_payload->>'historyId'),'restore');
  end if;
 else result=public.bbva_api_v2(p_action,p_payload,p_token_hash);
 end if;
 return result||jsonb_build_object('account',account);
end $function$
;
revoke all on function public.bbva_api_v3(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api_v3(text,jsonb,text) to service_role;
