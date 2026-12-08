begin;
create table if not exists public.credit_packages(id integer primary key check(id=1),config jsonb not null);
alter table public.credit_packages enable row level security;
revoke all on public.credit_packages from public,anon,authenticated;
grant select,update on public.credit_packages to service_role;
insert into public.credit_packages values(1,'{"packages":[{"quantity":5,"discount":0,"active":true},{"quantity":10,"discount":2,"active":true},{"quantity":25,"discount":5,"active":true},{"quantity":50,"discount":7.5,"active":true},{"quantity":100,"discount":10,"active":true},{"quantity":250,"discount":15,"active":true}],"promotions":[]}'::jsonb) on conflict do nothing;
commit;
