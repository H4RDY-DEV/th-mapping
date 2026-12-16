-- V32.8.5: run once after V32.8.2 migrations. No order or credit resets.
begin;
-- Add only newly introduced pricing keys; keep current configured prices.
update public.service_pricing set config=jsonb_set(config,'{services}',
  '{"stage1":10,"stage2":15,"eco_tuning":10,"stage1plus":null,"egr":0.25,"dpf":0.25,"adblue":0.25,"gpf":0.25,"decat":0.25,"o2":0.25,"dtc":0.25,"swirl":0.25,"vmax":0.25,"boost_launch":null,"no_lift_shift":0.25,"rpm":0.25,"cold":0.25,"startstop":0.25,"throttle_response":0.25,"sport":0,"multimap":null,"pops":0.25,"popcorn":0.25,"rolling_antilag":null,"flaps":0.25,"active_sound_off":0.25,"tcu_tune":null,"tcu_stage2":null,"tcu_stage3":null,"tcu_stage4":null}'::jsonb || (config->'services') ||
  case when (config->'services')?'eco_tuning' then '{}'::jsonb
       else jsonb_build_object('eco_tuning',coalesce((config->'services'->>'stage1')::numeric,10)+coalesce((config->'services'->>'economy')::numeric,0)) end
) where id=1;
create or replace function public.submit_order(p_id uuid,p_dealer uuid,p_stage text,p_details jsonb,p_path text) returns uuid language plpgsql security definer set search_path=public as $$
declare c numeric:=0; prices jsonb; x text; amount numeric; quotation boolean:=false;
begin
 select config->'services' into prices from service_pricing where id=1 for share;
 if prices is null or p_stage not in ('eco_tuning','stage1','stage1plus','stage2','stage3','options') or jsonb_typeof(p_details->'extras') is distinct from 'array' then raise exception 'Invalid order'; end if;
 if p_details->>'termsVersion' is distinct from '3285-1' or coalesce(p_details->>'termsAcceptedAt','')='' then raise exception 'Submission terms missing'; end if;
 if (select count(*) from jsonb_array_elements_text(p_details->'extras'))<>(select count(distinct v) from jsonb_array_elements_text(p_details->'extras') v) then raise exception 'Duplicate options'; end if;
 if p_stage='options' and jsonb_array_length(p_details->'extras')=0 then raise exception 'Select a service'; end if;
 if (select count(*) from jsonb_array_elements_text(p_details->'extras') v where v in ('tcu_tune','tcu_stage2','tcu_stage3','tcu_stage4'))>1 then raise exception 'Select one gearbox stage'; end if;
 if p_stage='stage3' then quotation:=true;
 elsif p_stage<>'options' then
    amount:=(prices->>p_stage)::numeric; if amount is null then quotation:=true; elsif amount<0 or amount*4<>trunc(amount*4) then raise exception 'Invalid pricing'; else c:=c+amount; end if;
 end if;
 for x in select jsonb_array_elements_text(p_details->'extras') loop
    if x not in ('egr','dpf','adblue','gpf','decat','o2','dtc','swirl','vmax','boost_launch','no_lift_shift','rpm','cold','startstop','throttle_response','sport','multimap','pops','popcorn','rolling_antilag','flaps','active_sound_off','tcu_tune','tcu_stage2','tcu_stage3','tcu_stage4') then raise exception 'Invalid option'; end if;
    amount:=(prices->>x)::numeric; if amount is null then quotation:=true; elsif amount<0 or amount*4<>trunc(amount*4) then raise exception 'Invalid pricing'; else c:=c+amount; end if;
 end loop;
 if quotation then c:=0; end if;
 if (p_details->>'expected_credits')::numeric is distinct from c or (p_details->>'priceOnRequest')::boolean is distinct from quotation then raise exception 'Price changed. Refresh configuration and try again'; end if;
 insert into file_orders(id,dealer,stage,credits,details,path) values(p_id,p_dealer,p_stage,c,p_details,p_path);
 perform credit_change(p_dealer,-c,'File request',p_dealer,'order:'||p_id);
 return p_id;
end $$;
revoke all on function public.submit_order(uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.submit_order(uuid,uuid,text,jsonb,text) to service_role;
create or replace function public.gochip_claim_v3285(p_id uuid,p_engine bigint,p_services jsonb,p_trial boolean,p_review boolean)
returns text language plpgsql security invoker set search_path=public as $$
declare c public.gochip_control; o public.file_orders; expected jsonb; x text; mapped text;
begin
 if p_engine is null or p_engine<=0 or p_trial is null or p_review is null or jsonb_typeof(p_services) is distinct from 'array' then return 'not-eligible'; end if;
 if jsonb_array_length(p_services)<1 or jsonb_array_length(p_services)>30
 or (select count(*) from jsonb_array_elements_text(p_services))<>(select count(distinct x) from jsonb_array_elements_text(p_services) x)
 or exists(select 1 from jsonb_array_elements_text(p_services) x where x not in ('eco_tuning','stage1','stage1plus','stage2','egr_delete','dpf_delete','adblue_delete','gpf_delete','decat','lambda_delete','dtc_off','swirl_flaps','vmax_delete','boost_launch','no_lift_shift','rev_limit_up','cold_start_off','start_stop_off','throttle_response','sport_display','multimap','pops_bangs','hardcut_popcorn','rolling_antilag','exhaust_flap','active_sound_off'))
 then return 'not-eligible'; end if;
 select * into c from public.gochip_control where id=1 for update;
 if not found then raise exception 'Supplier controls missing'; end if;
 select * into o from public.file_orders where id=p_id for update;
 if not found or o.status<>'pending' or o.gochip_state<>'manual' or o.revision<>0 or o.returned_at is not null or o.result_path is not null
 or o.stage not in ('eco_tuning','stage1','stage1plus','stage2','options') or coalesce(o.details->>'priceOnRequest','false')='true' or o.details->>'fileType'='TCU' or jsonb_typeof(o.details->'extras') is distinct from 'array'
 or o.gochip_engine_id is not null or o.gochip_order_id is not null or o.gochip_file_id is not null or o.gochip_services is not null
 or jsonb_typeof(o.support_history) is distinct from 'array' or jsonb_array_length(o.support_history)<>0

 then return 'not-eligible'; end if;
 -- Reconstruct exact services from the locked order, including legacy economy requests.
 if o.stage='options' then expected:='[]'::jsonb;
 elsif o.stage='stage1' and (o.details->'extras')?'economy' then expected:=jsonb_build_array('eco_tuning');
 else expected:=jsonb_build_array(o.stage); end if;
 for x in select jsonb_array_elements_text(o.details->'extras') loop
  if x='economy' and o.stage='stage1' then continue; end if;
  mapped:=case x when 'egr' then 'egr_delete' when 'dpf' then 'dpf_delete' when 'adblue' then 'adblue_delete' when 'gpf' then 'gpf_delete' when 'decat' then 'decat' when 'o2' then 'lambda_delete' when 'dtc' then 'dtc_off' when 'swirl' then 'swirl_flaps' when 'vmax' then 'vmax_delete' when 'boost_launch' then 'boost_launch' when 'no_lift_shift' then 'no_lift_shift' when 'rpm' then 'rev_limit_up' when 'cold' then 'cold_start_off' when 'startstop' then 'start_stop_off' when 'throttle_response' then 'throttle_response' when 'sport' then 'sport_display' when 'multimap' then 'multimap' when 'pops' then 'pops_bangs' when 'popcorn' then 'hardcut_popcorn' when 'rolling_antilag' then 'rolling_antilag' when 'flaps' then 'exhaust_flap' when 'active_sound_off' then 'active_sound_off' else null end;
  if mapped is null then return 'not-eligible'; end if;
  expected:=expected||jsonb_build_array(mapped);
 end loop;
 if expected is distinct from p_services then return 'not-eligible'; end if;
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
 and result_path is null and revision=0 and stage in ('stage1','stage2','eco_tuning','stage1plus','options') and coalesce(details->>'priceOnRequest','false')<>'true' and coalesce(details->>'fileType','ECU')<>'TCU'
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
 and status in ('pending','completed') and result_path is null and revision=0 and stage in ('stage1','stage2','eco_tuning','stage1plus','options') and coalesce(details->>'priceOnRequest','false')<>'true' and coalesce(details->>'fileType','ECU')<>'TCU'
 and ((gochip_services is null and details->'extras'='[]'::jsonb) or (jsonb_typeof(gochip_services)='array' and jsonb_array_length(gochip_services)>0)) and p_path=dealer::text||'/'||id::text||'/gochip-result.bin'
 and not exists(select 1 from jsonb_array_elements(support_history) m where m->>'role'='dealer');
 return found;
end $$;


revoke all on function public.gochip_claim_v3285(uuid,bigint,jsonb,boolean,boolean),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.gochip_claim_v3285(uuid,bigint,jsonb,boolean,boolean),public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text) to service_role;
create or replace function public.gochip_credit_failure_v328(p_id uuid,p_code text,p_order text,p_file text,p_charge numeric,p_status text)
returns boolean language plpgsql security invoker set search_path=public as $$
declare existing_order boolean := p_order is not null or p_file is not null or p_code='UNPAID_ORDER_UNVERIFIED';
begin
 if p_code is null or p_code !~ '^[A-Z0-9_]{1,64}$' then raise exception 'Invalid credit alert'; end if;
 perform 1 from public.gochip_control where id=1 for update;
 update public.file_orders set gochip_state=case when existing_order then 'manual_credit_review' else 'manual_credit' end,
 gochip_order_id=p_order,gochip_file_id=p_file,gochip_status=p_status,gochip_credits_charged=p_charge,gochip_charge_verified=false,
 gochip_delivery_state='review',gochip_delivery_error=case when existing_order then 'Supplier payment not confirmed; reconcile existing order before manual processing' else 'Supplier credit/payment rejection; assigned to engineers' end
 where id=p_id and (gochip_state='submitting' or (gochip_state='manual' and p_code in ('SESSION_PAYMENT_REJECTED','OPTIONS_PAYMENT_REJECTED','QUOTE_PAYMENT_REJECTED')));
 if not found then return false; end if;
 update public.gochip_control set funding_blocked=true,alert_code=p_code,alert_at=now(),alert_order_id=p_id,
 -- A confirmed refusal consumes no trial credit; the funding lock still
 -- prevents retry until an administrator explicitly clears it.
 trial_order_id=case when not existing_order and trial_order_id=p_id then null else trial_order_id end,
 trial_started_at=case when not existing_order and trial_order_id=p_id then null else trial_started_at end
 where id=1;
 return true;
end $$;

revoke all on function public.gochip_credit_failure_v328(uuid,text,text,text,numeric,text) from public,anon,authenticated;
grant execute on function public.gochip_credit_failure_v328(uuid,text,text,text,numeric,text) to service_role;
commit;
