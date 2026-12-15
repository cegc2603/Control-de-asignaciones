create table bbva_control.regions(name text primary key check(length(name) between 2 and 80),created_by text not null,created_at timestamptz not null default now());
alter table bbva_control.regions enable row level security;
revoke all on bbva_control.regions from public,anon,authenticated;
insert into bbva_control.regions(name,created_by) values ('Baja California','system'),('Baja California Sur','system'),('Chihuahua','system'),('Sonora','system'),('Nuevo León','system');
create or replace function bbva_control.field_permission(k text) returns text language sql immutable set search_path='' as $$
 select case when k in ('uda','sucursal','cr','desc','region','estatus','prov','encargado','tipo','fichero','folio','comentarios') then 'assignments.edit' when k in ('fAsig','fCert','fCot','fIni','fLim','fFin','alcancesPend','slaCert','slaExec','slaClose','slaPay') then 'deadlines.edit' when k in ('accesos','cert','caratula','actaIni','actaEnt','ppt','vobo') then 'documents.edit' when k='documentos' then 'documents.edit' when k='visitas' then 'visits.edit' when k in ('costo','venta','fFact','fPago','cobro') then 'finance.edit' else null end
$$;

alter function public.bbva_api(text,jsonb,text) rename to bbva_api_v3;
create function public.bbva_api(p_action text,p_payload jsonb default '{}',p_token_hash text default '') returns jsonb language plpgsql security definer set search_path='' as $$
declare account jsonb;c jsonb;result jsonb;
begin
 if p_action not in ('regions','region-add','patch') then return public.bbva_api_v3(p_action,p_payload,p_token_hash);end if;
 account=public.bbva_api_v3('session','{}',p_token_hash);
 if account ? 'error' then return account;end if;
 if p_action='patch' then
  for c in select value from jsonb_array_elements(p_payload->'changes') loop
   if c->>'kind'='udas' and c->'before'='null'::jsonb and jsonb_array_length(coalesce(c->'after'->'documentos','[]'))>0 and not coalesce((account->'permissions'->>'documents.edit')::boolean,false) then return jsonb_build_object('error','Tu cuenta no puede agregar documentos.','status',403,'account',account);end if;
  end loop;
  return public.bbva_api_v3(p_action,p_payload,p_token_hash);
 end if;
 if p_action='region-add' then
  if account->>'role'<>'admin' then return jsonb_build_object('error','Solo el administrador puede agregar estados.','status',403,'account',account);end if;
  if p_payload->>'name' is null or p_payload->>'name' not in ('Aguascalientes','Baja California','Baja California Sur','Campeche','Chiapas','Chihuahua','Ciudad de México','Coahuila','Colima','Durango','Estado de México','Guanajuato','Guerrero','Hidalgo','Jalisco','Michoacán','Morelos','Nayarit','Nuevo León','Oaxaca','Puebla','Querétaro','Quintana Roo','San Luis Potosí','Sinaloa','Sonora','Tabasco','Tamaulipas','Tlaxcala','Veracruz','Yucatán','Zacatecas') then return jsonb_build_object('error','Selecciona un estado válido de México.','status',400,'account',account);end if;
  insert into bbva_control.regions(name,created_by) values(p_payload->>'name',account->>'username') on conflict do nothing;
 end if;
 select jsonb_agg(name order by name) into result from bbva_control.regions;
 return jsonb_build_object('regions',result,'account',account);
end $$;
revoke all on function public.bbva_api(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api(text,jsonb,text) to service_role;
