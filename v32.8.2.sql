-- V32.8.2 requires V32.8 and V32.8.1. Does not clear orders, credits or trial reservations.
begin;
alter table public.file_orders add column if not exists gochip_review_required boolean not null default false;
create table if not exists public.th_catalogue_ecu_overrides(
 engine_id bigint primary key,
 source_ecu text,
 corrected_ecu text not null check (length(corrected_ecu) between 1 and 120),
 reason text not null check (length(reason) between 1 and 500),
 updated_by uuid not null,
 updated_at timestamptz not null default now()
);
alter table public.th_catalogue_ecu_overrides enable row level security;
revoke all on public.th_catalogue_ecu_overrides from public,anon,authenticated;
grant select,insert,update,delete on public.th_catalogue_ecu_overrides to service_role;
-- Corrections are stored separately from licensed provider data and scoped to one engine ID.
create or replace function public.gochip_correct_ecu_v3282(p_engine bigint,p_ecu text,p_reason text,p_actor uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
declare src text;
begin
 select data->>'ecu_type' into src from public.th_catalogue where kind='engines' and id=p_engine and data->>'autoEligible'='true' for share;
 if not found or p_actor is null then return false; end if;
 if p_ecu is null then delete from public.th_catalogue_ecu_overrides where engine_id=p_engine; return true; end if;
 if length(btrim(p_ecu)) not between 1 and 120 or length(btrim(p_reason)) not between 1 and 500 or p_reason is null then return false; end if;
 insert into public.th_catalogue_ecu_overrides(engine_id,source_ecu,corrected_ecu,reason,updated_by)
 values(p_engine,src,btrim(p_ecu),btrim(p_reason),p_actor)
 on conflict(engine_id) do update set source_ecu=excluded.source_ecu,corrected_ecu=excluded.corrected_ecu,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=now();
 return true;
end $$;
create or replace function public.gochip_claim_v3282(p_id uuid,p_engine bigint,p_services jsonb,p_trial boolean,p_review boolean)
returns text language plpgsql security invoker set search_path=public as $$
declare c public.gochip_control; o public.file_orders;
begin
 if p_engine is null or p_engine<=0 or p_trial is null or p_review is null or jsonb_typeof(p_services) is distinct from 'array' then return 'not-eligible'; end if;
 if jsonb_array_length(p_services)<1 or jsonb_array_length(p_services)>30
 or p_services->>0 not in ('stage1','stage2','eco_tuning')
 or (select count(*) from jsonb_array_elements_text(p_services))<>(select count(distinct x) from jsonb_array_elements_text(p_services) x)
 or exists(select 1 from jsonb_array_elements_text(p_services) x where x not in ('stage1','stage2','eco_tuning','sport_display','exhaust_flap','dpf_delete','egr_delete','lambda_delete','swirl_flaps','adblue_delete','gpf_delete','dtc_off','pops_bangs','hardcut_popcorn','vmax_delete','rev_limit_up','start_stop_off','cold_start_off'))
 or (select count(*) from jsonb_array_elements_text(p_services) x where x in ('stage1','stage2','eco_tuning'))<>1
 then return 'not-eligible'; end if;
 select * into c from public.gochip_control where id=1 for update;
 if not found then raise exception 'Supplier controls missing'; end if;
 select * into o from public.file_orders where id=p_id for update;
 if not found or o.status<>'pending' or o.gochip_state<>'manual' or o.revision<>0 or o.returned_at is not null or o.result_path is not null
 or o.stage not in ('stage1','stage2') or jsonb_typeof(o.details->'extras') is distinct from 'array'
 or o.gochip_engine_id is not null or o.gochip_order_id is not null or o.gochip_file_id is not null or o.gochip_services is not null
 or jsonb_typeof(o.support_history) is distinct from 'array' or jsonb_array_length(o.support_history)<>0
 or (p_services->>0<>o.stage and not (o.stage='stage1' and p_services->>0='eco_tuning' and (o.details->'extras')?'economy'))
 then return 'not-eligible'; end if;
 if c.funding_blocked then
  update public.file_orders set gochip_state='manual_credit',gochip_delivery_state='review',gochip_delivery_error='Supplier funding paused; assigned to engineers' where id=p_id;
  return 'credit-blocked';
 end if;
 if p_trial and c.trial_order_id is not null then
  update public.file_orders set gochip_delivery_error='One-credit trial already reserved; assigned to engineers' where id=p_id;
  return 'trial-used';
 end if;
 update public.file_orders set gochip_state='submitting',gochip_engine_id=p_engine,gochip_services=p_services,gochip_trial=p_trial,gochip_review_required=p_review,gochip_delivery_error=case when p_review then 'Supplier engineer assessment requested; no automatic return' else null end where id=p_id;
 if p_trial then update public.gochip_control set trial_order_id=p_id,trial_started_at=now() where id=1; end if;
 return 'claimed';
end $$;


create or replace function public.gochip_claim_download(p_id uuid,p_file text)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set gochip_delivery_state='downloading',gochip_delivery_started_at=now(),gochip_delivery_error=null
 where id=p_id and gochip_file_id=p_file and gochip_state='submitted' and gochip_review_required=false
 and gochip_status='done' and gochip_delivery_state='waiting'
 and ((gochip_services is null and gochip_credits_charged=1) or (gochip_services is not null and gochip_charge_verified=true and (gochip_credits_charged=1 or (gochip_trial=true and gochip_credits_charged=0)))) and status in ('pending','completed')
 and result_path is null and revision=0 and stage in ('stage1','stage2')
 and ((gochip_services is null and details->'extras'='[]'::jsonb) or (jsonb_typeof(gochip_services)='array' and jsonb_array_length(gochip_services)>0))
 and not exists(select 1 from jsonb_array_elements(support_history) m where m->>'role'='dealer');
 return found;
end $$;

-- A file is exposed to the dealer only after a verified private upload and a
-- fresh atomic state check. Never overwrite an existing result.
create or replace function public.gochip_finish_download(p_id uuid,p_file text,p_path text,p_sha text)
returns boolean language plpgsql security invoker set search_path=public as $$
declare msg text := 'Your requested remap is ready. Supplier file integrity verified by SHA-256; confirm vehicle/software compatibility and follow normal flashing checks.';
begin
 if p_sha is null or p_sha !~ '^[a-f0-9]{64}$' then raise exception 'Invalid digest'; end if;
 update file_orders set status='completed',result_path=p_path,return_note=msg,
 returned_at=now(),updated_at=now(),gochip_state='delivered',
 gochip_delivery_state='delivered',gochip_delivery_error=null,gochip_sha256=p_sha,gochip_delivered_at=now(),
 support_history=support_history || jsonb_build_array(jsonb_build_object('role','admin','message',msg,'at',now(),'attachment',p_path))
 where id=p_id and gochip_file_id=p_file and gochip_state='submitted' and gochip_review_required=false and gochip_status='done'
 and gochip_delivery_state='downloading' and ((gochip_services is null and gochip_credits_charged=1) or (gochip_services is not null and gochip_charge_verified=true and (gochip_credits_charged=1 or (gochip_trial=true and gochip_credits_charged=0))))
 and status in ('pending','completed') and result_path is null and revision=0 and stage in ('stage1','stage2')
 and ((gochip_services is null and details->'extras'='[]'::jsonb) or (jsonb_typeof(gochip_services)='array' and jsonb_array_length(gochip_services)>0)) and p_path=dealer::text||'/'||id::text||'/gochip-result.bin'
 and not exists(select 1 from jsonb_array_elements(support_history) m where m->>'role'='dealer');
 return found;
end $$;

revoke all on function public.gochip_claim_v3282(uuid,bigint,jsonb,boolean,boolean),public.gochip_correct_ecu_v3282(bigint,text,text,uuid),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.gochip_claim_v3282(uuid,bigint,jsonb,boolean,boolean),public.gochip_correct_ecu_v3282(bigint,text,text,uuid),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text) to service_role;
commit;
