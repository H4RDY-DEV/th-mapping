-- Apply after v32.6.sql and previous TH-Mapping migrations.
begin;
alter table public.file_orders
 add column if not exists gochip_credits_charged numeric,
 add column if not exists gochip_delivery_state text not null default 'waiting',
 add column if not exists gochip_delivery_error text,
 add column if not exists gochip_delivery_started_at timestamptz,
 add column if not exists gochip_last_polled_at timestamptz,
 add column if not exists gochip_sha256 text,
 add column if not exists gochip_delivered_at timestamptz;
create index if not exists gochip_delivery_poll on public.file_orders(gochip_last_polled_at asc nulls first) where gochip_state='submitted' and gochip_delivery_state='waiting';

-- Strengthen the existing paid-submission claim. A changed support
-- conversation cannot be automatically charged or routed after submission.
create or replace function public.gochip_claim(p_id uuid,p_engine bigint)
returns boolean language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set gochip_state='submitting',gochip_engine_id=p_engine
 where id=p_id and status='pending' and gochip_state='manual' and revision=0
 and returned_at is null and result_path is null and stage in ('stage1','stage2')
 and details->'extras'='[]'::jsonb and p_engine>0
 and not exists(select 1 from jsonb_array_elements(support_history) m where m->>'role'='dealer');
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
 and gochip_credits_charged=1 and status in ('pending','completed')
 and result_path is null and revision=0 and stage in ('stage1','stage2')
 and details->'extras'='[]'::jsonb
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
 and gochip_delivery_state='downloading' and gochip_credits_charged=1
 and status in ('pending','completed') and result_path is null and revision=0 and stage in ('stage1','stage2')
 and details->'extras'='[]'::jsonb and p_path=dealer::text||'/'||id::text||'/gochip-result.bin'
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
 where id=p_id and gochip_state in ('submitted','uncertain','provider_update')
 and (gochip_delivery_state<>'downloading' or gochip_delivery_started_at < now()-interval '5 minutes');
 return found;
end $$;

revoke all on function public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text),public.gochip_reconcile_v327(uuid) from public,anon,authenticated;
grant execute on function public.gochip_claim_download(uuid,text),public.gochip_finish_download(uuid,text,text,text),public.gochip_reconcile_v327(uuid) to service_role;
commit;
