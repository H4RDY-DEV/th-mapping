begin;
create or replace function public.chat_message_v27(p_id uuid,p_dealer uuid,p_role text,p_message text,p_path text,p_filename text) returns void language plpgsql security invoker set search_path=public as $$
begin
 if p_role not in ('admin','dealer') or length(coalesce(p_message,''))>4000 or (length(trim(coalesce(p_message,'')))=0 and p_path is null) or (p_role='admin' and p_path is not null) then raise exception 'Invalid message'; end if;
 update file_orders set status=case when p_role='dealer' then 'pending' else status end, revision=revision+case when p_role='dealer' and status='completed' then 1 else 0 end, updated_at=now(), support_history=support_history || jsonb_build_array(jsonb_build_object('role',p_role,'message',p_message,'at',now(),'attachment',p_path,'filename',p_filename)) where id=p_id and dealer=p_dealer and status in ('pending','completed');
 if not found then raise exception 'Request unavailable'; end if;
end $$;
revoke all on function public.chat_message_v27(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.chat_message_v27(uuid,uuid,text,text,text,text) to service_role;
commit;
