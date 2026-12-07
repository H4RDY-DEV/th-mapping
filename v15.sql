alter table public.file_orders add column if not exists return_note text;
alter table public.file_orders add column if not exists returned_at timestamptz;
create or replace function public.return_file_v15(p_id uuid,p_path text,p_note text) returns void language plpgsql security invoker set search_path=public as $$
begin
 update public.file_orders set status='completed',result_path=p_path,return_note=p_note,returned_at=now() where id=p_id and status='pending';
 if not found then raise exception 'Order not pending'; end if;
end $$;
revoke all on function public.return_file_v15(uuid,text,text) from public,anon,authenticated;
grant execute on function public.return_file_v15(uuid,text,text) to service_role;
