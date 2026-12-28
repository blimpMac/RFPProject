-- One-off Finance dates. The RFP service checks the active Finance Head before writes.
begin;
create table if not exists public.rfp_custom_holidays (
  day date primary key,
  name text not null check (length(btrim(name)) between 1 and 80),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint weekdays_only check (extract(isodow from day) between 1 and 5)
);
alter table public.rfp_custom_holidays enable row level security;
revoke all on table public.rfp_custom_holidays from public, anon, authenticated;
grant select,insert,update,delete on table public.rfp_custom_holidays to service_role;
commit;
