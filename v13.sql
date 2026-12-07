begin;
alter table public.credit_accounts alter column balance type numeric(14,2);
alter table public.credit_ledger alter column delta type numeric(14,2);
alter table public.file_orders alter column credits type numeric(14,2);
drop function if exists public.credit_change(uuid,bigint,text,uuid,text);
create or replace function public.credit_change(p_dealer uuid,p_delta numeric,p_reason text,p_actor uuid,p_ref text) returns numeric language plpgsql security definer set search_path=public as $$
declare b numeric; begin
insert into credit_accounts(dealer) values(p_dealer) on conflict do nothing;
select balance into b from credit_accounts where dealer=p_dealer for update;
if p_ref is not null and exists(select 1 from credit_ledger where reference=p_ref) then return b; end if;
if p_delta*4<>trunc(p_delta*4) then raise exception 'Invalid credit increment'; end if;
if b+p_delta<0 then raise exception 'Insufficient credits'; end if;
update credit_accounts set balance=b+p_delta where dealer=p_dealer;
insert into credit_ledger(dealer,delta,reason,actor,reference) values(p_dealer,p_delta,p_reason,p_actor,p_ref);
return b+p_delta; end $$;
create or replace function public.submit_order(p_id uuid,p_dealer uuid,p_stage text,p_details jsonb,p_path text) returns uuid language plpgsql security definer set search_path=public as $$
declare c numeric; begin
c:=case p_stage when 'stage1' then 10 when 'stage2' then 15 when 'stage3' then 0 else null end;
if c is null then raise exception 'Unsupported stage'; end if;
if jsonb_typeof(p_details->'extras') is distinct from 'array' then raise exception 'Invalid options'; end if;
if exists(select 1 from jsonb_array_elements_text(p_details->'extras') x where x not in ('launch','flaps','hot','map','sport','economy','oil')) or (select count(*) from jsonb_array_elements_text(p_details->'extras'))<>(select count(distinct x) from jsonb_array_elements_text(p_details->'extras') x) then raise exception 'Invalid options'; end if;
if p_stage<>'stage1' and (p_details->'extras') ? 'economy' then raise exception 'Invalid economy option'; end if;
if p_stage<>'stage3' then c:=c+0.25*(select count(*) from jsonb_array_elements_text(p_details->'extras') x where x in ('launch','flaps','hot','map')); end if;
insert into file_orders(id,dealer,stage,credits,details,path) values(p_id,p_dealer,p_stage,c,p_details,p_path);
perform credit_change(p_dealer,-c,'File request',p_dealer,'order:'||p_id); return p_id; end $$;
create or replace function public.reject_order(p_id uuid,p_actor uuid) returns void language plpgsql security definer set search_path=public as $$
declare o file_orders; begin select * into o from file_orders where id=p_id for update; if not found or o.status<>'pending' then raise exception 'Order not pending'; end if; perform credit_change(o.dealer,o.credits,'Declined order refund',p_actor,'refund:'||p_id); update file_orders set status='declined' where id=p_id; end $$;
revoke all on function public.credit_change(uuid,numeric,text,uuid,text),public.submit_order(uuid,uuid,text,jsonb,text),public.reject_order(uuid,uuid) from public,anon,authenticated;
grant execute on function public.credit_change(uuid,numeric,text,uuid,text),public.submit_order(uuid,uuid,text,jsonb,text),public.reject_order(uuid,uuid) to service_role;

commit;
