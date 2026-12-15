create function bbva_control.normalize_uda(u jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare o jsonb;
begin
 o='{"slaCert":7,"slaExec":15,"slaClose":7,"slaPay":120,"alcancesPend":false,"fCot":"","fFact":"","fPago":"","fichero":"Correctivo","folio":""}'::jsonb||u;
 if jsonb_typeof(o->'visitas') is distinct from 'array' then o=o||'{"visitas":[]}'::jsonb;end if;
 if coalesce(o->>'tipo','')='' then o=o||jsonb_build_object('tipo',case when strpos(o->>'desc','PERSIANA')>0 then 'PIC' when strpos(o->>'desc','ATM')>0 or strpos(o->>'desc','cajero')>0 then 'RAS' when strpos(o->>'desc','PISO')>0 then 'Interceramic' else 'General' end);end if;
 if o->>'slaPay'='15' then o=o||'{"slaPay":120}'::jsonb;end if;
 if not o ? 'encargado' then o=o||'{"encargado":""}'::jsonb;end if;
 o=o||jsonb_build_object('estatus',case o->>'estatus' when 'Certificación' then 'Por certificar' when 'En Espera' then case when coalesce(o->>'fCert','')<>'' then 'Esperando VoBo' else 'Por certificar' end when 'Trabajos Iniciados' then 'En obra' when 'Pausado' then 'En pausa' when 'Completado' then case when coalesce(o->>'fPago','')<>'' then 'Pagada' else 'Por cobrar' end when 'Cancelado' then 'Cancelada' when 'Desestimado' then 'Desestimada' else o->>'estatus' end);
 return o;
end $$;
revoke all on function bbva_control.normalize_uda(jsonb) from public,anon,authenticated;
update bbva_control.state set data=jsonb_set(data,'{udas}',(select jsonb_agg(bbva_control.normalize_uda(u) order by ord) from jsonb_array_elements(data->'udas') with ordinality as x(u,ord))) where id;
create or replace function bbva_control.patch(p_actor text,p_payload jsonb,p_operation text default 'patch') returns jsonb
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
  current_row=coalesce(current_row,'null'::jsonb);actual_before=current_row;candidate=c->'after';if c->>'kind'='udas' and jsonb_typeof(candidate)='object' then candidate=bbva_control.normalize_uda(candidate);end if;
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

