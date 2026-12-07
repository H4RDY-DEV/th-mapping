begin;
create or replace function public.reject_order(p_id uuid,p_actor uuid) returns void language plpgsql security definer set search_path=public as $$
declare o public.file_orders; begin
 select * into o from public.file_orders where id=p_id for update;
 if not found or o.status<>'pending' then raise exception 'Order not pending'; end if;
 perform public.credit_change(o.dealer,o.credits,'Declined order refund',p_actor,'refund:'||p_id);
 update public.file_orders set status='declined',updated_at=now(),support_history=support_history || jsonb_build_array(jsonb_build_object('role','admin','message','Request declined. '||o.credits||' credits refunded.','at',now())) where id=p_id;
end $$;
revoke all on function public.reject_order(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reject_order(uuid,uuid) to service_role;
commit;
