begin;
create schema synapso_sync_private;
revoke all on schema synapso_sync_private from public, anon, authenticated, service_role;
grant usage on schema synapso_sync_private to authenticated;

create table synapso_sync_private.members (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false
);
create table public.synapso_sync_records (
  owner_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  revision integer not null check (revision > 0),
  value jsonb,
  primary key (owner_id,id),
  check (octet_length(id) <= 132),
  check (value is null or octet_length(value::text) <= 286720)
);
create table synapso_sync_private.receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  operation uuid not null,
  id text not null,
  base_revision integer not null,
  request_value jsonb,
  response jsonb not null,
  primary key (owner_id,operation)
);
alter table public.synapso_sync_records enable row level security;
alter table synapso_sync_private.members enable row level security;
alter table synapso_sync_private.receipts enable row level security;
revoke all on public.synapso_sync_records from public, anon, authenticated, service_role;
grant select on public.synapso_sync_records to authenticated;
revoke all on synapso_sync_private.members, synapso_sync_private.receipts from public, anon, authenticated, service_role;

create function synapso_sync_private.allowed()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from synapso_sync_private.members m join auth.users u on u.id=m.owner_id
    where m.owner_id = auth.uid() and m.enabled and u.is_anonymous is false)
$$;
revoke all on function synapso_sync_private.allowed() from public, anon, authenticated, service_role;
grant execute on function synapso_sync_private.allowed() to authenticated;
create function public.synapso_sync_access()
returns boolean language sql stable security invoker set search_path = ''
as $$ select synapso_sync_private.allowed() $$;
revoke all on function public.synapso_sync_access() from public, anon, authenticated, service_role;
grant execute on function public.synapso_sync_access() to authenticated;
create policy read_own on public.synapso_sync_records for select to authenticated
using (owner_id = (select auth.uid()) and (select synapso_sync_private.allowed()));

create function synapso_sync_private.apply(p_id text, p_base_revision integer, p_operation uuid, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  v jsonb := nullif(p_value, 'null'::jsonb);
  prev synapso_sync_private.receipts%rowtype;
  rev integer;
  prior_value jsonb;
  reply jsonb;
  kind text;
begin
  if uid is null or not synapso_sync_private.allowed() then
    raise exception using errcode = '42501', message = 'synapso_sync_not_allowed';
  end if;
  if p_id is null or octet_length(p_id)>132 or p_base_revision is null or p_base_revision<0 or p_operation is null then
    raise exception using errcode = '22023', message = 'synapso_sync_invalid_request';
  end if;
  kind := case
    when p_id in ('study:bundle','review:queue','pm.known','pm.skip','pm.imported','pm.legacy')
      or p_id ~ '^pm[.](grade|steps|recall|out|roots|seen|srs)[.][a-z0-9_-]{1,48}$' then 'object'
    when p_id = 'pm.runs' or p_id ~ '^pm[.]outAns[.][a-z0-9_-]{1,48}$' then 'array'
    when p_id ~ '^pm[.](doneAt|rootsSkip)[.][a-z0-9_-]{1,48}$' then 'number'
    when p_id ~ '^pm[.](ans|redo)[.][a-z0-9_-]{1,48}[.][A-Za-z0-9_-]{1,72}$'
      or p_id ~ '^pm[.]rans[.][a-z0-9_-]{1,48}$'
      or p_id ~ '^pm[.]bankAns[.][A-Za-z0-9._-]{1,120}$' then 'string'
  end;
  if kind is null then
    raise exception using errcode = '22023', message = 'synapso_sync_invalid_id';
  end if;
  if v is not null and (octet_length(v::text)>286720 or jsonb_typeof(v)<>kind
      or (p_id='study:bundle' and (not v ?& array['marks','drafts'] or
        v-array['marks','drafts'] <> '{}'::jsonb or jsonb_typeof(v->'marks')<>'object' or jsonb_typeof(v->'drafts')<>'object'))
      or (p_id='review:queue' and (not v ?& array['plans','drafts','aided','misses'] or
        v-array['plans','drafts','aided','misses'] <> '{}'::jsonb or jsonb_typeof(v->'plans')<>'object'
        or jsonb_typeof(v->'drafts')<>'object' or jsonb_typeof(v->'aided')<>'object' or jsonb_typeof(v->'misses')<>'object'))) then
    raise exception using errcode = '22023', message = 'synapso_sync_invalid_value';
  end if;
  if p_id='study:bundle' and v is not null then
    if exists (select 1 from jsonb_each(v->'marks') e
      where e.key !~ '^[A-Za-z0-9._-]{1,120}$' or e.key in ('__proto__','constructor','prototype')
        or case when jsonb_typeof(e.value)='number'
          then (e.value::text)::numeric < 5e-324 or (e.value::text)::numeric > 1.7976931348623157e308
          else true end)
       or exists (select 1 from jsonb_each(v->'drafts') e
      where e.key !~ '^[A-Za-z0-9._-]{1,120}$' or e.key in ('__proto__','constructor','prototype')
        or jsonb_typeof(e.value)<>'string'
        or char_length(e.value #>> '{}') + regexp_count(e.value #>> '{}', U&'[\+010000-\+10FFFF]')>1000) then
      raise exception using errcode = '22023', message = 'synapso_sync_invalid_study_entry';
    end if;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text, 742680));
  if not synapso_sync_private.allowed() then
    raise exception using errcode = '42501', message = 'synapso_sync_not_allowed';
  end if;
  select r.* into prev from synapso_sync_private.receipts r where r.owner_id=uid and r.operation=p_operation;
  if found then
    if prev.id is distinct from p_id or prev.base_revision is distinct from p_base_revision or prev.request_value is distinct from v then
      raise exception using errcode = '22023', message = 'synapso_sync_operation_reused';
    end if;
    return prev.response;
  end if;
  select r.revision,r.value into rev,prior_value from public.synapso_sync_records r where r.owner_id=uid and r.id=p_id;
  rev := coalesce(rev,0);
  if rev <> p_base_revision then
    reply := pg_catalog.jsonb_build_object('status','conflict','revision',rev,'value',prior_value);
  else
    insert into public.synapso_sync_records(owner_id,id,revision,value) values (uid,p_id,rev+1,v)
      on conflict (owner_id,id) do update set revision=excluded.revision,value=excluded.value;
    reply := pg_catalog.jsonb_build_object('status','applied','revision',rev+1,'value',v);
  end if;
  insert into synapso_sync_private.receipts(owner_id,operation,id,base_revision,request_value,response)
    values (uid,p_operation,p_id,p_base_revision,v,reply);
  return reply;
end
$$;
revoke all on function synapso_sync_private.apply(text,integer,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function synapso_sync_private.apply(text,integer,uuid,jsonb) to authenticated;
create function public.synapso_sync_apply(p_id text, p_base_revision integer, p_operation uuid, p_value jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select synapso_sync_private.apply(p_id,p_base_revision,p_operation,p_value) $$;
revoke all on function public.synapso_sync_apply(text,integer,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.synapso_sync_apply(text,integer,uuid,jsonb) to authenticated;
commit;
