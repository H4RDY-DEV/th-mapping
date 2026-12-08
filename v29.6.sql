begin;
create table if not exists public.service_pricing(id integer primary key check(id=1),config jsonb not null);
alter table public.service_pricing enable row level security;
revoke all on public.service_pricing from public,anon,authenticated;
grant select,update on public.service_pricing to service_role;
insert into public.service_pricing values(1,'{"unit_pence": 1500, "services": {"stage1": 10, "stage2": 15, "launch": 0.25, "sport": 0, "flaps": 0.25, "economy": 0, "hot": 0.25, "map": 0.25, "injector": 0.25, "stock": 0.25, "oil": 0, "dpf": 0.25, "egr": 0.25, "o2": 0.25, "swirl": 0.25, "adblue": 0.25, "gpf": 0.25, "ags": 0.25, "sap": 0.25, "dtc": 0.25, "cvn": 0.25, "pops": 0.25, "popcorn": 0.25, "vmax": 0.25, "limited": 0.25, "rpm": 0.25, "soft": 0.25, "cod": 0.25, "maf": 0.25, "startstop": 0.25, "cold": 0.25, "clone": 0.25}}'::jsonb) on conflict do nothing;
create or replace function public.submit_order(p_id uuid,p_dealer uuid,p_stage text,p_details jsonb,p_path text) returns uuid language plpgsql security definer set search_path=public as $$
declare c numeric; prices jsonb; x text; begin
select config->'services' into prices from service_pricing where id=1 for share;
if p_stage not in ('stage1','stage2','stage3') or jsonb_typeof(p_details->'extras') is distinct from 'array' then raise exception 'Invalid order'; end if;
if (select count(*) from jsonb_array_elements_text(p_details->'extras'))<>(select count(distinct v) from jsonb_array_elements_text(p_details->'extras') v) then raise exception 'Duplicate options'; end if;
c:=case when p_stage='stage3' then 0 else (prices->>p_stage)::numeric end;
for x in select jsonb_array_elements_text(p_details->'extras') loop
if x not in ('launch','sport','flaps','economy','hot','map','injector','stock','oil','dpf','egr','o2','swirl','adblue','gpf','ags','sap','dtc','cvn','pops','popcorn','vmax','limited','rpm','soft','cod','maf','startstop','cold','clone') or (x='economy' and p_stage<>'stage1') then raise exception 'Invalid option'; end if;
if p_stage<>'stage3' then c:=c+(prices->>x)::numeric; end if;
end loop;
if c is null or (p_details->>'expected_credits')::numeric is distinct from c then raise exception 'Price changed. Refresh configuration and try again'; end if;
insert into file_orders(id,dealer,stage,credits,details,path) values(p_id,p_dealer,p_stage,c,p_details,p_path);
perform credit_change(p_dealer,-c,'File request',p_dealer,'order:'||p_id); return p_id; end $$;
revoke all on function public.submit_order(uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_order(uuid,uuid,text,jsonb,text) to service_role;
commit;
