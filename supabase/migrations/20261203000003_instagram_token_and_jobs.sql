-- Task 4, slice E: the daily jobs' state.
-- * instagram_token holds the one long-lived Instagram token the daily job refreshes. Only the
--   service role (the cron job) reads or writes it: RLS is on with no policies, and anon and
--   authenticated hold no privilege at all. Admins see only its dates, through
--   instagram_token_status().
-- * job_runs records when each scheduled job last started, last succeeded and its last error.
--   Admins read it (/admin); only the service role writes.

create table public.instagram_token (
  id smallint primary key default 1 check (id = 1),
  access_token text not null check (char_length(access_token) between 1 and 1000),
  expires_at timestamptz not null,
  refreshed_at timestamptz not null default now(),
  -- sha256 (hex) of the INSTAGRAM_ACCESS_TOKEN this row was seeded from, so a new env token re-seeds
  env_token_sha256 text
);

alter table public.instagram_token enable row level security;

revoke all on public.instagram_token from public, anon, authenticated;
grant all on public.instagram_token to service_role;

create table public.job_runs (
  job text primary key check (job in ('import', 'cleanup', 'token_refresh')),
  last_started_at timestamptz,
  last_ok_at timestamptz,
  last_error text check (char_length(last_error) <= 300)
);

alter table public.job_runs enable row level security;

revoke all on public.job_runs from public, anon, authenticated;
grant all on public.job_runs to service_role;
grant select on public.job_runs to authenticated;

create policy job_runs_admin_select on public.job_runs
  for select to authenticated
  using ((select public.is_admin()));

-- The token's dates for /admin. Never the token itself.
create function public.instagram_token_status()
returns table (expires_at timestamptz, refreshed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  return query select t.expires_at, t.refreshed_at from public.instagram_token t where t.id = 1;
end;
$$;

revoke execute on function public.instagram_token_status() from public, anon;
grant execute on function public.instagram_token_status() to authenticated;
