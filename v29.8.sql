-- Requires v29.7.sql. Scheduled physical cleanup; API rejects expired codes independently.
create extension if not exists pg_cron;
select cron.schedule('th-mapping-expired-promotions','* * * * *', $job$
update public.credit_packages
set config=jsonb_set(config,'{promotions}',coalesce((select jsonb_agg(p) from jsonb_array_elements(config->'promotions') p where p->>'expiresAt' is null or (p->>'expiresAt')::timestamptz > now()),'[]'::jsonb))
where exists(select 1 from jsonb_array_elements(config->'promotions') p where p->>'expiresAt' is not null and (p->>'expiresAt')::timestamptz <= now());
$job$);
