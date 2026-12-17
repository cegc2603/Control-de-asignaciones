alter table bbva_control.history add column changes jsonb not null default '[]'::jsonb;
alter table bbva_control.history add column operation text not null default 'legacy';
create table bbva_control.requests (id uuid primary key, actor text not null, payload jsonb not null, created_at timestamptz not null default now());
alter table bbva_control.requests enable row level security;
insert into bbva_control.history(version,data,actor,operation) select version,data,'system-upgrade','checkpoint' from bbva_control.state where id;
-- Tag expense-derived costs without changing existing amounts.
update bbva_control.state set data=jsonb_set(data,'{udas}',(select jsonb_agg(case when exists(select 1 from jsonb_array_elements(data->'gastos') g where g->>'uda'=u->>'uda') then u||'{"costoOrigen":"gastos"}'::jsonb else u end order by ord) from jsonb_array_elements(data->'udas') with ordinality as x(u,ord))) where id;

create function bbva_control.patch(p_actor text,p_payload jsonb,p_operation text default 'patch') returns jsonb
language plpgsql security definer set search_path='' as $$
declare s bbva_control.state; c jsonb; current_row jsonb; candidate jsonb; rows_json jsonb; d jsonb; current_compare jsonb; expected_compare jsonb; committed jsonb='[]'; result_changes jsonb='[]'; totals numeric; prior_request bbva_control.requests; actual_before jsonb; v_cost_unchanged boolean;
begin
 select * into s from bbva_control.state where id for update;
 select * into prior_request from bbva_control.requests where id=(p_payload->>'requestId')::uuid;
 if found then
  if prior_request.actor<>p_actor or prior_request.payload<>p_payload then return jsonb_build_object('error','Identificador de solicitud ya utilizado.','status',409); end if;
  return jsonb_build_object('version',s.version,'data',s.data,'replayed',true);
 end if;
 d=s.data;
 for c in select value from jsonb_array_elements(p_payload->'changes') loop
  select value into current_row from jsonb_array_elements(d->(c->>'kind')) where case when c->>'kind'='udas' then value->>'uda' else value->>'id' end=c->>'id';
  current_row=coalesce(current_row,'null'::jsonb);actual_before=current_row;candidate=c->'after';
  current_compare=current_row;expected_compare=c->'before';
  v_cost_unchanged=c->>'kind'='udas' and jsonb_typeof(candidate)='object' and jsonb_typeof(expected_compare)='object' and candidate->'costo'=expected_compare->'costo';
  if v_cost_unchanged then current_compare=current_compare-'costo'-'costoOrigen';expected_compare=expected_compare-'costo'-'costoOrigen';end if;
  if current_compare is distinct from expected_compare then
   return jsonb_build_object('error','Este registro cambió desde que lo abriste: '||(c->>'id')||'. Tu borrador está conservado.','status',409,'record',c->>'id');
  end if;
  if v_cost_unchanged and jsonb_typeof(current_row)='object' then candidate=candidate||jsonb_build_object('costo',current_row->'costo');if current_row ? 'costoOrigen' then candidate=candidate||jsonb_build_object('costoOrigen',current_row->'costoOrigen');end if;end if;
  if candidate='null'::jsonb then
   select coalesce(jsonb_agg(value order by ord),'[]') into rows_json from jsonb_array_elements(d->(c->>'kind')) with ordinality as x(value,ord) where case when c->>'kind'='udas' then value->>'uda' else value->>'id' end<>c->>'id';
  elsif current_row='null'::jsonb then rows_json=jsonb_build_array(candidate)||(d->(c->>'kind'));
  else
   select jsonb_agg(case when case when c->>'kind'='udas' then value->>'uda' else value->>'id' end=c->>'id' then candidate else value end order by ord) into rows_json from jsonb_array_elements(d->(c->>'kind')) with ordinality as x(value,ord);
  end if;
  d=jsonb_set(d,array[c->>'kind'],coalesce(rows_json,'[]'));
  committed=committed||jsonb_build_array(jsonb_build_object('kind',c->>'kind','id',c->>'id','before',actual_before,'after',candidate));
 end loop;
 if exists(select 1 from jsonb_array_elements(d->'gastos') g where not exists(select 1 from jsonb_array_elements(d->'udas') u where u->>'uda'=g->>'uda')) then return jsonb_build_object('error','Hay gastos asociados. Actualiza y revisa la asignación antes de eliminarla.','status',409);end if;
 select coalesce(jsonb_agg(case when u->>'costoOrigen'='gastos' or exists(select 1 from jsonb_array_elements(d->'gastos') g where g->>'uda'=u->>'uda') then u||jsonb_build_object('costo',coalesce((select round(sum((g->>'monto')::numeric),2) from jsonb_array_elements(d->'gastos') g where g->>'uda'=u->>'uda'),0),'costoOrigen','gastos') else u end order by ord),'[]') into rows_json from jsonb_array_elements(d->'udas') with ordinality as x(u,ord);
 d=jsonb_set(d,'{udas}',rows_json);
 -- Record actual before/after values, including costs derived from expense changes.
 for c in select value from jsonb_array_elements(committed) loop
  select value into current_row from jsonb_array_elements(d->(c->>'kind')) where case when c->>'kind'='udas' then value->>'uda' else value->>'id' end=c->>'id';
  result_changes=result_changes||jsonb_build_array(c||jsonb_build_object('after',coalesce(current_row,'null'::jsonb)));
 end loop;
 for c in select value from jsonb_array_elements(d->'udas') loop
  select value into current_row from jsonb_array_elements(s.data->'udas') where value->>'uda'=c->>'uda';
  if current_row is distinct from c and not exists(select 1 from jsonb_array_elements(result_changes) v where v->>'kind'='udas' and v->>'id'=c->>'uda') then
   result_changes=result_changes||jsonb_build_array(jsonb_build_object('kind','udas','id',c->>'uda','before',coalesce(current_row,'null'::jsonb),'after',c));
  end if;
 end loop;
 insert into bbva_control.history(version,data,actor,changes,operation) values(s.version,s.data,p_actor,result_changes,p_operation);
 update bbva_control.state set data=d,version=version+1,updated_at=now(),updated_by=p_actor where id returning * into s;
 insert into bbva_control.requests(id,actor,payload) values((p_payload->>'requestId')::uuid,p_actor,p_payload);
 return jsonb_build_object('version',s.version,'data',s.data,'updatedAt',s.updated_at);
end $$;
revoke all on function bbva_control.patch(text,jsonb,text) from public,anon,authenticated;

alter function public.bbva_api(text,jsonb,text) rename to bbva_api_legacy;
create function public.bbva_api(p_action text,p_payload jsonb default '{}',p_token_hash text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare u bbva_control.users; h bbva_control.history; s bbva_control.state; c jsonb; current_row jsonb; inverse jsonb='[]'; response jsonb; d jsonb; rows_json jsonb; all_changes jsonb='[]'; k text; expected_request bbva_control.requests;
begin
 if p_action not in ('patch','history','history-detail','restore','import','save') then return public.bbva_api_legacy(p_action,p_payload,p_token_hash);end if;
 select a.* into u from bbva_control.sessions x join bbva_control.users a using(username) where x.token_hash=p_token_hash and x.expires_at>now();
 if u.username is null then return jsonb_build_object('error','Inicia sesión para continuar.','status',401);end if;
 if p_action='patch' then return bbva_control.patch(u.username,p_payload);end if;
 if p_action='history' then
  select jsonb_agg(to_jsonb(t) order by t.id desc) into response from (select id,version,actor,created_at,operation,jsonb_array_length(changes) as count,coalesce((select jsonb_agg(jsonb_build_object('kind',v->>'kind','id',v->>'id','action',case when v->'before'='null'::jsonb then 'creado' when v->'after'='null'::jsonb then 'eliminado' else 'modificado' end)) from jsonb_array_elements(changes) v),'[]') as records from bbva_control.history where id<coalesce((p_payload->>'before')::bigint,9223372036854775807) order by id desc limit 30) t;
  return jsonb_build_object('entries',coalesce(response,'[]'));
 end if;
 if p_action='history-detail' then
  select * into h from bbva_control.history where id=(p_payload->>'id')::bigint;
  if not found then return jsonb_build_object('error','Cambio no encontrado.','status',404);end if;
  return jsonb_build_object('id',h.id,'changes',h.changes,'actor',h.actor,'createdAt',h.created_at,'operation',h.operation);
 end if;
 if p_action='save' or p_action='import' then
  if p_action='import' and u.role<>'admin' then return jsonb_build_object('error','Solo el administrador puede restaurar datos.','status',403);end if;
  select * into s from bbva_control.state where id for update;
  if p_payload ? 'requestId' then
   select * into expected_request from bbva_control.requests where id=(p_payload->>'requestId')::uuid;
   if found then
    if expected_request.actor<>u.username or expected_request.payload<>p_payload then return jsonb_build_object('error','Solicitud ya utilizada.','status',409);end if;
    return jsonb_build_object('version',s.version,'data',s.data,'replayed',true);
   end if;
  end if;
  d=p_payload->'data';
  select coalesce(jsonb_agg(case when a->>'costoOrigen'='gastos' or exists(select 1 from jsonb_array_elements(d->'gastos') g where g->>'uda'=a->>'uda') or exists(select 1 from jsonb_array_elements(s.data->'gastos') g where g->>'uda'=a->>'uda') then a||jsonb_build_object('costo',coalesce((select round(sum((g->>'monto')::numeric),2) from jsonb_array_elements(d->'gastos') g where g->>'uda'=a->>'uda'),0),'costoOrigen','gastos') else a end order by ord),'[]') into rows_json from jsonb_array_elements(d->'udas') with ordinality as x(a,ord);
  d=jsonb_set(d,'{udas}',rows_json);
  response=public.bbva_api_legacy('save',p_payload||jsonb_build_object('data',d),p_token_hash);
  if response ? 'error' then return response;end if;
  foreach k in array array['udas','gastos'] loop
   for c in select value from jsonb_array_elements(s.data->k) union select value from jsonb_array_elements(d->k) loop
    select value into current_row from jsonb_array_elements(s.data->k) where case when k='udas' then value->>'uda'=c->>'uda' else value->>'id'=c->>'id' end;
    select value into rows_json from jsonb_array_elements(d->k) where case when k='udas' then value->>'uda'=c->>'uda' else value->>'id'=c->>'id' end;
    if current_row is distinct from rows_json and not exists(select 1 from jsonb_array_elements(all_changes) v where v->>'kind'=k and v->>'id'=case when k='udas' then c->>'uda' else c->>'id' end) then all_changes=all_changes||jsonb_build_array(jsonb_build_object('kind',k,'id',case when k='udas' then c->>'uda' else c->>'id' end,'before',coalesce(current_row,'null'::jsonb),'after',coalesce(rows_json,'null'::jsonb)));end if;
   end loop;
  end loop;
  update bbva_control.history set changes=all_changes,operation=case when p_action='import' then 'import' else 'legacy' end where version=s.version and actor=u.username;
  if p_payload ? 'requestId' then insert into bbva_control.requests(id,actor,payload) values((p_payload->>'requestId')::uuid,u.username,p_payload);end if;
  return response||jsonb_build_object('data',d);
 end if;
 if u.role<>'admin' then return jsonb_build_object('error','Solo el administrador puede restaurar datos.','status',403);end if;

 if p_action='restore' then
  select * into s from bbva_control.state where id for update;
  -- An already committed restore is safe to retry after a lost network response.
  if exists(select 1 from bbva_control.requests where id=(p_payload->>'requestId')::uuid and actor=u.username and payload->>'historyId'=p_payload->>'historyId') then return jsonb_build_object('version',s.version,'data',s.data,'replayed',true);end if;
  if s.version<>(p_payload->>'version')::bigint then return jsonb_build_object('error','Hay cambios nuevos. Actualiza el historial antes de restaurar.','status',409);end if;
  select * into h from bbva_control.history where id=(p_payload->>'historyId')::bigint;
  if not found or jsonb_array_length(h.changes)=0 then return jsonb_build_object('error','Esta versión antigua solo puede recuperarse mediante un respaldo revisado.','status',400);end if;
  for c in select value from jsonb_array_elements(h.changes) loop
   select value into current_row from jsonb_array_elements(s.data->(c->>'kind')) where case when c->>'kind'='udas' then value->>'uda' else value->>'id' end=c->>'id';
   inverse=inverse||jsonb_build_array(jsonb_build_object('kind',c->>'kind','id',c->>'id','before',coalesce(current_row,'null'::jsonb),'after',c->'before'));
  end loop;
  return bbva_control.patch(u.username,jsonb_build_object('requestId',p_payload->>'requestId','changes',inverse,'historyId',p_payload->>'historyId'),'restore');
 end if;
 return jsonb_build_object('error','Acción no disponible.','status',404);
end $$;
revoke all on function public.bbva_api(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api(text,jsonb,text) to service_role;
