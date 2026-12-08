begin;
create table if not exists public.th_catalogue (kind text not null, id bigint not null, parent bigint, data jsonb not null, primary key(kind,id));
create index if not exists th_catalogue_parent on public.th_catalogue(kind,parent);
alter table public.th_catalogue enable row level security;
revoke all on public.th_catalogue from anon,authenticated;
grant select,insert,update,delete on public.th_catalogue to service_role;
alter table public.file_orders add column if not exists gochip_status text;
commit;
