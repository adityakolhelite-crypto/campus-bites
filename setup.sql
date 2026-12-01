create table if not exists public.campus_state (
 id integer primary key, version integer not null, payload text not null
);
create table if not exists public.campus_sessions (
 token text primary key, username text not null, expires bigint not null
);
alter table public.campus_state enable row level security;
alter table public.campus_sessions enable row level security;
revoke all on public.campus_state, public.campus_sessions from public, anon, authenticated;
grant select,insert,update,delete on public.campus_state, public.campus_sessions to service_role;
