alter table public.file_orders add column if not exists support_history jsonb not null default '[]'::jsonb;
alter table public.file_orders add column if not exists revision integer not null default 0;
alter table public.file_orders add column if not exists updated_at timestamptz;
create or replace function public.reopen_file_v17(p_id uuid,p_dealer uuid,p_message text) returns void language plpgsql security invoker set search_path=public as $$
begin
 if length(trim(p_message)) not between 1 and 4000 then raise exception 'Invalid message'; end if;
 update file_orders set status='pending',revision=revision+1,updated_at=now(),support_history=support_history || jsonb_build_array(jsonb_build_object('role','dealer','message',p_message,'at',now())) where id=p_id and dealer=p_dealer and status='completed';
 if not found then raise exception 'Order not returned'; end if;
end $$;
create or replace function public.return_file_v15(p_id uuid,p_path text,p_note text) returns void language plpgsql security invoker set search_path=public as $$
begin
 update file_orders set status='completed',result_path=p_path,return_note=p_note,returned_at=now(),updated_at=now(),support_history=support_history || jsonb_build_array(jsonb_build_object('role','admin','message',p_note,'at',now())) where id=p_id and status='pending';
 if not found then raise exception 'Order not pending'; end if;
end $$;
revoke all on function public.reopen_file_v17(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.reopen_file_v17(uuid,uuid,text) to service_role;
