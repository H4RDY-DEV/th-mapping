begin;
alter table public.file_orders add column if not exists gochip_state text not null default 'manual', add column if not exists gochip_order_id text, add column if not exists gochip_file_id text, add column if not exists gochip_engine_id bigint;
create unique index if not exists gochip_file_unique on public.file_orders(gochip_file_id) where gochip_file_id is not null;
create table if not exists public.gochip_engine_links (vehicle_key text primary key, engine_id bigint not null check(engine_id>0));
alter table public.gochip_engine_links enable row level security;
revoke all on public.gochip_engine_links from anon,authenticated;
grant select,insert,update,delete on public.gochip_engine_links to service_role;
create table if not exists public.gochip_events (digest text primary key, payload jsonb not null, received_at timestamptz default now());
alter table public.gochip_events enable row level security;
revoke all on public.gochip_events from anon,authenticated;
grant select,insert,update on public.gochip_events to service_role;
create or replace function public.gochip_claim(p_id uuid,p_engine bigint) returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set gochip_state='submitting',gochip_engine_id=p_engine where id=p_id and status='pending' and gochip_state='manual' and revision=0 and returned_at is null and stage in ('stage1','stage2') and details->'extras'='[]'::jsonb;
 return found;
end $$;
revoke all on function public.gochip_claim(uuid,bigint) from public,anon,authenticated;
grant execute on function public.gochip_claim(uuid,bigint) to service_role;
create or replace function public.chat_message_v27(p_id uuid,p_dealer uuid,p_role text,p_message text,p_path text,p_filename text) returns void language plpgsql security invoker set search_path=public as $$
begin
 if p_role not in ('admin','dealer') or length(coalesce(p_message,''))>4000 or (length(trim(coalesce(p_message,'')))=0 and p_path is null) or (p_role='admin' and p_path is not null) then raise exception 'Invalid message'; end if;
 update file_orders set status=case when p_role='dealer' then 'pending' else 'completed' end, returned_at=case when p_role='admin' then coalesce(returned_at,now()) else returned_at end, revision=revision+case when p_role='dealer' and status='completed' then 1 else 0 end, updated_at=now(), support_history=support_history || jsonb_build_array(jsonb_build_object('role',p_role,'message',p_message,'at',now(),'attachment',p_path,'filename',p_filename)) where id=p_id and dealer=p_dealer and status in ('pending','completed');
 if not found then raise exception 'Request unavailable'; end if;
end $$;
commit;
