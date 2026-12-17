-- Preserve existing access, then make each new capability independently configurable.
update bbva_control.users set permissions=jsonb_build_object('documents.view',true,'links.add',coalesce((permissions->>'documents.edit')::boolean,false),'links.delete',coalesce((permissions->>'documents.edit')::boolean,false),'excel.read',coalesce((permissions->>'finance.edit')::boolean,false),'excel.apply',coalesce((permissions->>'finance.edit')::boolean,false),'regions.manage',false)||permissions,permissions_version=permissions_version+1;
alter table bbva_control.users alter column permissions set default '{"gantt.view":true,"completed.view":true,"cancelled.view":true,"expenses.view":true,"finance.view":true,"history.view":true,"assignments.create":false,"assignments.edit":false,"deadlines.edit":false,"documents.edit":false,"visits.edit":false,"finance.edit":false,"expenses.create":false,"assignments.delete":false,"expenses.delete":false,"regions.manage":false,"documents.view":true,"links.add":false,"links.delete":false,"excel.read":false,"excel.apply":false,"data.export":false,"data.import":false,"history.restore":false}'::jsonb;
create or replace function bbva_control.effective_permissions(p_role text,p_permissions jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_object_agg(k,p_role='admin' or coalesce((p_permissions->>k)::boolean,case when k='documents.view' then true when k in ('links.add','links.delete') then coalesce((p_permissions->>'documents.edit')::boolean,false) when k in ('excel.read','excel.apply') then coalesce((p_permissions->>'finance.edit')::boolean,false) else false end)) from unnest(array['gantt.view','completed.view','cancelled.view','expenses.view','finance.view','history.view','assignments.create','assignments.edit','deadlines.edit','documents.edit','visits.edit','finance.edit','expenses.create','assignments.delete','expenses.delete','regions.manage','documents.view','links.add','links.delete','excel.read','excel.apply','data.export','data.import','history.restore']) k
$$;
create or replace function bbva_control.valid_permissions(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text;v jsonb;known jsonb=bbva_control.effective_permissions('member','{}');
begin
 if jsonb_typeof(p) is distinct from 'object' then return false;end if;
 for k,v in select * from jsonb_each(p) loop if not known ? k or jsonb_typeof(v)<>'boolean' then return false;end if;end loop;
 if coalesce((p->>'links.add')::boolean,false) and not(coalesce((p->>'documents.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'links.delete')::boolean,false) and not(coalesce((p->>'documents.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'excel.read')::boolean,false) and not(coalesce((p->>'finance.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'excel.apply')::boolean,false) and not(coalesce((p->>'excel.read')::boolean,false) and coalesce((p->>'finance.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'finance.edit')::boolean,false) and not(coalesce((p->>'finance.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'expenses.create')::boolean,false) and not(coalesce((p->>'expenses.view')::boolean,false) and coalesce((p->>'finance.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'expenses.delete')::boolean,false) and not(coalesce((p->>'expenses.view')::boolean,false) and coalesce((p->>'finance.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'data.import')::boolean,false) and not(coalesce((p->>'gantt.view')::boolean,false) and coalesce((p->>'completed.view')::boolean,false) and coalesce((p->>'cancelled.view')::boolean,false) and coalesce((p->>'expenses.view')::boolean,false) and coalesce((p->>'finance.view')::boolean,false) and coalesce((p->>'documents.view')::boolean,false)) then return false;end if;
 if coalesce((p->>'history.restore')::boolean,false) and not(coalesce((p->>'gantt.view')::boolean,false) and coalesce((p->>'completed.view')::boolean,false) and coalesce((p->>'cancelled.view')::boolean,false) and coalesce((p->>'expenses.view')::boolean,false) and coalesce((p->>'finance.view')::boolean,false) and coalesce((p->>'history.view')::boolean,false) and coalesce((p->>'documents.view')::boolean,false)) then return false;end if;
 if not(coalesce((p->>'gantt.view')::boolean,false) or coalesce((p->>'completed.view')::boolean,false) or coalesce((p->>'cancelled.view')::boolean,false)) then
 for k in select unnest(array['expenses.view','history.view','assignments.create','assignments.edit','deadlines.edit','documents.edit','visits.edit','assignments.delete','documents.view','data.export','links.add','links.delete','excel.read','excel.apply','finance.edit']) loop if coalesce((p->>k)::boolean,false) then return false;end if;end loop;end if;
 return true;
end $$;
create function bbva_control.can_change_links(p jsonb,b jsonb,a jsonb) returns boolean language sql immutable set search_path='' as $$
 select (coalesce((p->>'links.delete')::boolean,false) or not exists(select 1 from jsonb_array_elements(coalesce(b,'[]')) old where not exists(select 1 from jsonb_array_elements(coalesce(a,'[]')) new where new=old))) and (coalesce((p->>'links.add')::boolean,false) or not exists(select 1 from jsonb_array_elements(coalesce(a,'[]')) new where not exists(select 1 from jsonb_array_elements(coalesce(b,'[]')) old where old=new)))
$$;
revoke all on function bbva_control.can_change_links(jsonb,jsonb,jsonb) from public,anon,authenticated;
create or replace function public.bbva_api_v3(p_action text,p_payload jsonb default '{}',p_token_hash text default '') returns jsonb language plpgsql security definer set search_path='' as $$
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
     if not(p->>'finance.edit')::boolean and (coalesce((a->>'costo')::numeric,0)<>0 or coalesce((a->>'venta')::numeric,0)<>0 or coalesce(a->>'fFact','')<>'' or coalesce(a->>'fPago','')<>'') then return denied;end if;
     if not(p->>'documents.edit')::boolean then for k in select unnest(array['accesos','cert','caratula','actaIni','actaEnt','ppt','vobo']) loop if coalesce((a->>k)::boolean,false) then return denied;end if;end loop;end if;
     if not(p->>'visits.edit')::boolean and jsonb_array_length(coalesce(a->'visitas','[]'))>0 then return denied;end if;
     if not(p->>'deadlines.edit')::boolean then
      for k in select unnest(array['fCert','fCot','fIni','fLim','fFin']) loop if coalesce(a->>k,'')<>'' then return denied;end if;end loop;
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
end $$;
create or replace function public.bbva_api(p_action text,p_payload jsonb default '{}',p_token_hash text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare account jsonb;c jsonb;result jsonb;
begin
 if p_action not in ('regions','region-add','patch') then return public.bbva_api_v3(p_action,p_payload,p_token_hash);end if;
 account=public.bbva_api_v3('session','{}',p_token_hash);
 if account ? 'error' then return account;end if;
 if p_action='patch' then
  for c in select value from jsonb_array_elements(p_payload->'changes') loop
   if c->>'kind'='udas' and c->'before'='null'::jsonb and not bbva_control.can_change_links(account->'permissions','[]'::jsonb,c->'after'->'documentos') then return jsonb_build_object('error','Tu cuenta no puede agregar documentos.','status',403,'account',account);end if;
  end loop;
  return public.bbva_api_v3(p_action,p_payload,p_token_hash);
 end if;
 if p_action='region-add' then
  if not coalesce((account->'permissions'->>'regions.manage')::boolean,false) then return jsonb_build_object('error','Tu cuenta no tiene permiso para agregar estados.','status',403,'account',account);end if;
  if p_payload->>'name' is null or p_payload->>'name' not in ('Aguascalientes','Baja California','Baja California Sur','Campeche','Chiapas','Chihuahua','Ciudad de México','Coahuila','Colima','Durango','Estado de México','Guanajuato','Guerrero','Hidalgo','Jalisco','Michoacán','Morelos','Nayarit','Nuevo León','Oaxaca','Puebla','Querétaro','Quintana Roo','San Luis Potosí','Sinaloa','Sonora','Tabasco','Tamaulipas','Tlaxcala','Veracruz','Yucatán','Zacatecas') then return jsonb_build_object('error','Selecciona un estado válido de México.','status',400,'account',account);end if;
  insert into bbva_control.regions(name,created_by) values(p_payload->>'name',account->>'username') on conflict do nothing;
 end if;
 select jsonb_agg(name order by name) into result from bbva_control.regions;
 return jsonb_build_object('regions',result,'account',account);
end $$;
revoke all on function public.bbva_api(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api(text,jsonb,text) to service_role;
revoke all on function public.bbva_api_v3(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api_v3(text,jsonb,text) to service_role;
