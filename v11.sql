-- Run once in Supabase SQL editor. No browser access to financial tables.
create table if not exists public.credit_accounts (dealer uuid primary key, balance bigint not null default 0 check(balance>=0));
create table if not exists public.credit_ledger (id bigint generated always as identity primary key, dealer uuid not null, delta bigint not null, reason text not null, actor uuid, reference text unique, created_at timestamptz default now());
create table if not exists public.file_orders (id uuid primary key, dealer uuid not null, stage text not null, credits integer not null, details jsonb not null, path text not null, status text not null default 'pending', result_path text, created_at timestamptz default now());
alter table public.credit_accounts enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.file_orders enable row level security;
revoke all on public.credit_accounts,public.credit_ledger,public.file_orders from anon,authenticated;
insert into storage.buckets(id,name,public,file_size_limit) values ('ecu-private','ecu-private',false,16777216) on conflict(id) do nothing;
create or replace function public.credit_change(p_dealer uuid,p_delta bigint,p_reason text,p_actor uuid,p_ref text) returns bigint language plpgsql security definer set search_path=public as $$
declare b bigint; begin
insert into credit_accounts(dealer) values(p_dealer) on conflict do nothing;
select balance into b from credit_accounts where dealer=p_dealer for update;
if p_ref is not null and exists(select 1 from credit_ledger where reference=p_ref) then return b; end if;
if b+p_delta<0 then raise exception 'Insufficient credits'; end if;
update credit_accounts set balance=b+p_delta where dealer=p_dealer;
insert into credit_ledger(dealer,delta,reason,actor,reference) values(p_dealer,p_delta,p_reason,p_actor,p_ref);
return b+p_delta; end $$;
create or replace function public.submit_order(p_id uuid,p_dealer uuid,p_stage text,p_details jsonb,p_path text) returns uuid language plpgsql security definer set search_path=public as $$
declare c integer; begin
c:=case p_stage when 'stage1' then 10 when 'stage2' then 15 else null end;
if c is null then raise exception 'Unsupported stage'; end if;
insert into file_orders(id,dealer,stage,credits,details,path) values(p_id,p_dealer,p_stage,c,p_details,p_path);
perform credit_change(p_dealer,-c,'File request',p_dealer,'order:'||p_id); return p_id; end $$;
create or replace function public.reject_order(p_id uuid,p_actor uuid) returns void language plpgsql security definer set search_path=public as $$
declare o file_orders; begin select * into o from file_orders where id=p_id for update; if not found or o.status<>'pending' then raise exception 'Order not pending'; end if; perform credit_change(o.dealer,o.credits,'Declined order refund',p_actor,'refund:'||p_id); update file_orders set status='declined' where id=p_id; end $$;
revoke all on function public.credit_change(uuid,bigint,text,uuid,text),public.submit_order(uuid,uuid,text,jsonb,text),public.reject_order(uuid,uuid) from public,anon,authenticated;
grant execute on function public.credit_change(uuid,bigint,text,uuid,text),public.submit_order(uuid,uuid,text,jsonb,text),public.reject_order(uuid,uuid) to service_role;
