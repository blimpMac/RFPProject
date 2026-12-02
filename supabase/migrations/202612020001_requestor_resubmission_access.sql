begin;

create table if not exists public.requestor_resubmission_tokens (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.rfp_requests(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists requestor_resubmission_tokens_request_idx
  on public.requestor_resubmission_tokens(request_id, created_at desc);

alter table public.requestor_resubmission_tokens enable row level security;
revoke all on public.requestor_resubmission_tokens from public, anon, authenticated;
grant all on public.requestor_resubmission_tokens to service_role;

commit;
