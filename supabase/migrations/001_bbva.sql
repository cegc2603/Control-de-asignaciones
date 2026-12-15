create schema bbva_control;
revoke all on schema bbva_control from public, anon, authenticated;
create table bbva_control.users (
 username text primary key check (username ~ '^[a-z0-9_.-]{2,40}$'),
 salt text not null, hash text not null, iterations integer not null check(iterations between 100000 and 1000000),
 role text not null default 'member' check(role in ('admin','member')), created_at timestamptz not null default now()
);
create table bbva_control.sessions (
 token_hash text primary key, username text not null references bbva_control.users on delete cascade,
 expires_at timestamptz not null default now()+interval '8 hours'
);
create table bbva_control.state (
 id boolean primary key default true check(id), version bigint not null default 1,
 data jsonb not null, updated_at timestamptz not null default now(), updated_by text
);
create table bbva_control.history (
 id bigint generated always as identity primary key, version bigint not null,
 data jsonb not null, actor text not null, created_at timestamptz not null default now()
);
create table bbva_control.rate_limits (
 key text primary key, attempts integer not null default 1, reset_at timestamptz not null default now()+interval '15 minutes'
);
alter table bbva_control.users enable row level security;
alter table bbva_control.sessions enable row level security;
alter table bbva_control.state enable row level security;
alter table bbva_control.history enable row level security;
alter table bbva_control.rate_limits enable row level security;

-- A single, service-role-only entry point. No tables or credentials are exposed to browsers.
create function public.bbva_api(p_action text, p_payload jsonb default '{}', p_token_hash text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_user bbva_control.users; v_state bbva_control.state; v_attempts integer; v_result jsonb;
begin
 if p_action = 'credentials' then
   insert into bbva_control.rate_limits as r(key) values ('user:'||left(p_payload->>'username',100))
   on conflict(key) do update set attempts=case when r.reset_at < now() then 1 else r.attempts+1 end,
     reset_at=case when r.reset_at < now() then now()+interval '15 minutes' else r.reset_at end
   returning attempts into v_attempts;
   if v_attempts>10 then return jsonb_build_object('error','Demasiados intentos. Espera 15 minutos.','status',429); end if;
   select * into v_user from bbva_control.users where username=p_payload->>'username';
   return coalesce(to_jsonb(v_user),'{}');
 end if;
 if p_action = 'session-create' then
   delete from bbva_control.sessions where expires_at < now();
   insert into bbva_control.sessions(token_hash,username) values (p_token_hash,p_payload->>'username');
   delete from bbva_control.rate_limits where key='user:'||(p_payload->>'username');
   return jsonb_build_object('ok',true);
 end if;
 select u.* into v_user from bbva_control.sessions s join bbva_control.users u using(username)
 where s.token_hash=p_token_hash and s.expires_at>now();
 if v_user.username is null then return jsonb_build_object('error','Inicia sesión para continuar.','status',401); end if;
 if p_action='session' then return jsonb_build_object('username',v_user.username,'role',v_user.role); end if;
 if p_action='logout' then
   delete from bbva_control.sessions where token_hash=p_token_hash;
   return jsonb_build_object('ok',true);
 end if;
 if p_action='state' then
   select * into v_state from bbva_control.state where id;
   return jsonb_build_object('version',v_state.version,'data',v_state.data,'updatedAt',v_state.updated_at,'updatedBy',v_state.updated_by);
 end if;
 if p_action='save' then
   select * into v_state from bbva_control.state where id for update;
   if v_state.version <> (p_payload->>'version')::bigint then
     return jsonb_build_object('error','Otra persona guardó cambios. Descarga tu borrador y recarga antes de continuar.','status',409);
   end if;
   insert into bbva_control.history(version,data,actor) values(v_state.version,v_state.data,v_user.username);
   update bbva_control.state set data=p_payload->'data',version=version+1,updated_at=now(),updated_by=v_user.username where id returning * into v_state;
   return jsonb_build_object('version',v_state.version,'updatedAt',v_state.updated_at);
 end if;
 if p_action='users' then
   if v_user.role='admin' then select jsonb_agg(jsonb_build_object('u',username,'role',role)) into v_result from bbva_control.users;
   else v_result=jsonb_build_array(jsonb_build_object('u',v_user.username,'role',v_user.role)); end if;
   return jsonb_build_object('users',coalesce(v_result,'[]'));
 end if;
 if p_action='user-create' then
   if v_user.role<>'admin' then return jsonb_build_object('error','Solo el administrador puede crear usuarios.','status',403); end if;
   if exists(select 1 from bbva_control.users where username=p_payload->>'username') then return jsonb_build_object('error','El usuario ya existe.','status',409); end if;
   insert into bbva_control.users(username,salt,hash,iterations) values(p_payload->>'username',p_payload->>'salt',p_payload->>'hash', (p_payload->>'iterations')::integer);
   return jsonb_build_object('ok',true);
 end if;
 if p_action='password' then
   if v_user.role<>'admin' and v_user.username<>p_payload->>'username' then return jsonb_build_object('error','No tienes permiso.','status',403); end if;
   update bbva_control.users set salt=p_payload->>'salt',hash=p_payload->>'hash',iterations=(p_payload->>'iterations')::integer where username=p_payload->>'username';
   if not found then return jsonb_build_object('error','Usuario no encontrado.','status',404); end if;
   delete from bbva_control.sessions where username=p_payload->>'username' and token_hash<>p_token_hash;
   return jsonb_build_object('ok',true);
 end if;
 if p_action='user-delete' then
   if v_user.role<>'admin' then return jsonb_build_object('error','Solo el administrador puede quitar usuarios.','status',403); end if;
   if exists(select 1 from bbva_control.users where username=p_payload->>'username' and role='admin') then return jsonb_build_object('error','No se puede eliminar al administrador.','status',400); end if;
   delete from bbva_control.users where username=p_payload->>'username';
   return jsonb_build_object('ok',true);
 end if;
 return jsonb_build_object('error','Acción no disponible.','status',404);
end $$;
revoke all on function public.bbva_api(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.bbva_api(text,jsonb,text) to service_role;
