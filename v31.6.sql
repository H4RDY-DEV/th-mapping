create table if not exists public.site_settings (id integer primary key check (id=1), config jsonb not null);
alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;
grant select, update on public.site_settings to service_role;
insert into public.site_settings values (1,'{"vat":true,"engineers":"schedule","start":"08:00","end":"02:00","fileOpen":true,"website":"online","api":"unknown","processing":"unknown"}') on conflict (id) do nothing;
