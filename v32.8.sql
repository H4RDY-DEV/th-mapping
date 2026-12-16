-- Requires v32.7.sql. Applies only additive changes/replacements to supplier workflow.
begin;
alter table public.file_orders
 add column if not exists gochip_services jsonb,
 add column if not exists gochip_trial boolean not null default false,
 add column if not exists gochip_charge_verified boolean;

create table if not exists public.gochip_control (
 id integer primary key check(id=1),
 funding_blocked boolean not null default false,
 alert_code text, alert_at timestamptz, alert_order_id uuid,
 trial_order_id uuid, trial_started_at timestamptz
);
insert into public.gochip_control(id) values(1) on conflict do nothing;
alter table public.gochip_control enable row level security;
revoke all on public.gochip_control from public,anon,authenticated;
grant select,update on public.gochip_control to service_role;

create or replace function public.gochip_claim_v328(p_id uuid,p_engine bigint,p_services jsonb,p_trial boolean)
returns text language plpgsql security invoker set search_path=public as $$
declare c public.gochip_control; o public.file_orders;
begin
 if p_engine is null or p_engine<=0 or p_trial is null or jsonb_typeof(p_services) is distinct from 'array' then return 'not-eligible'; end if;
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
 or exists(select 1 from jsonb_array_elements(o.support_history) m where m->>'role'='dealer')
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
 update public.file_orders set gochip_state='submitting',gochip_engine_id=p_engine,gochip_services=p_services,gochip_trial=p_trial,gochip_delivery_error=null where id=p_id;
 if p_trial then update public.gochip_control set trial_order_id=p_id,trial_started_at=now() where id=1; end if;
 return 'claimed';
end $$;

-- A definite rejected order has no vendor ID. Route directly to engineers and
-- atomically pause future API submissions. An existing unpaid order is locked
-- until reconciled. Do not refund dealer credits or discard original files.
create or replace function public.gochip_credit_failure_v328(p_id uuid,p_code text,p_order text,p_file text,p_charge numeric,p_status text)
returns boolean language plpgsql security invoker set search_path=public as $$
declare existing_order boolean := p_order is not null or p_file is not null or p_code='UNPAID_ORDER_UNVERIFIED';
begin
 if p_code is null or p_code !~ '^[A-Z0-9_]{1,64}$' then raise exception 'Invalid credit alert'; end if;
 perform 1 from public.gochip_control where id=1 for update;
 update public.file_orders set gochip_state=case when existing_order then 'manual_credit_review' else 'manual_credit' end,
 gochip_order_id=p_order,gochip_file_id=p_file,gochip_status=p_status,gochip_credits_charged=p_charge,gochip_charge_verified=false,
 gochip_delivery_state='review',gochip_delivery_error=case when existing_order then 'Supplier payment not confirmed; reconcile existing order before manual processing' else 'Supplier credit/payment rejection; assigned to engineers' end
 where id=p_id and (gochip_state='submitting' or (gochip_state='manual' and p_code='SESSION_PAYMENT_REJECTED'));
 if not found then return false; end if;
 update public.gochip_control set funding_blocked=true,alert_code=p_code,alert_at=now(),alert_order_id=p_id,
 -- A confirmed refusal consumes no trial credit; the funding lock still
 -- prevents retry until an administrator explicitly clears it.
 trial_order_id=case when not existing_order and trial_order_id=p_id then null else trial_order_id end,
 trial_started_at=case when not existing_order and trial_order_id=p_id then null else trial_started_at end
 where id=1;
 return true;
end $$;

create or replace function public.gochip_resume_v328() returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update public.gochip_control set funding_blocked=false,alert_code=null,alert_at=null,alert_order_id=null where id=1 and funding_blocked=true;
 return found;
end $$;
-- One download attempt per order, even if polling and webhook arrive together.
-- No claim on old jobs without a recorded, confirmed charge.
create or replace function public.gochip_claim_download(p_id uuid,p_file text)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set gochip_delivery_state='downloading',gochip_delivery_started_at=now(),gochip_delivery_error=null
 where id=p_id and gochip_file_id=p_file and gochip_state='submitted'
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
 where id=p_id and gochip_file_id=p_file and gochip_state='submitted' and gochip_status='done'
 and gochip_delivery_state='downloading' and ((gochip_services is null and gochip_credits_charged=1) or (gochip_services is not null and gochip_charge_verified=true and (gochip_credits_charged=1 or (gochip_trial=true and gochip_credits_charged=0))))
 and status in ('pending','completed') and result_path is null and revision=0 and stage in ('stage1','stage2')
 and ((gochip_services is null and details->'extras'='[]'::jsonb) or (jsonb_typeof(gochip_services)='array' and jsonb_array_length(gochip_services)>0)) and p_path=dealer::text||'/'||id::text||'/gochip-result.bin'
 and not exists(select 1 from jsonb_array_elements(support_history) m where m->>'role'='dealer');
 return found;
end $$;

-- Manual recovery is explicit. It cannot race an active download. A stale
-- lease may be reconciled after five minutes; it is never automatically retried.
create or replace function public.gochip_reconcile_v327(p_id uuid)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set gochip_state='reconciled',gochip_delivery_state='review',
 gochip_delivery_error='Manual handling authorised',
 status=case when result_path is null and status='completed' then 'pending' else status end,updated_at=now()
 where id=p_id and gochip_state in ('submitted','uncertain','provider_update','manual_credit_review')
 and (gochip_delivery_state<>'downloading' or gochip_delivery_started_at < now()-interval '5 minutes');
 return found;
end $$;

revoke all on function public.gochip_claim_v328(uuid,bigint,jsonb,boolean),public.gochip_credit_failure_v328(uuid,text,text,text,numeric,text),public.gochip_resume_v328(),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text),public.gochip_reconcile_v327(uuid) from public,anon,authenticated;
grant execute on function public.gochip_claim_v328(uuid,bigint,jsonb,boolean),public.gochip_credit_failure_v328(uuid,text,text,text,numeric,text),public.gochip_resume_v328(),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text),public.gochip_reconcile_v327(uuid) to service_role;
commit;
