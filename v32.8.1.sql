-- Requires v32.8.sql; no existing orders or data are reset.
begin;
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
 update public.file_orders set gochip_state='submitting',gochip_engine_id=p_engine,gochip_services=p_services,gochip_trial=p_trial,gochip_delivery_error=null where id=p_id;
 if p_trial then update public.gochip_control set trial_order_id=p_id,trial_started_at=now() where id=1; end if;
 return 'claimed';
end $$;


revoke all on function public.gochip_claim_v328(uuid,bigint,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.gochip_claim_v328(uuid,bigint,jsonb,boolean) to service_role;
commit;
