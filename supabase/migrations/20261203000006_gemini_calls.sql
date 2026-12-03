-- Task 4, slice D: count Gemini calls per NZ day so the app can warn (once a day, through Sentry)
-- when the day passes 80% of GEMINI_DAILY_BUDGET.
-- * Only the service role writes the counter, through record_gemini_call(). Users cannot pad the
--   count or use up the day's one alert.
-- * Admins read it (the /admin "Gemini today" line).

create table public.gemini_calls (
  day date primary key,
  calls integer not null default 0 check (calls >= 0),
  alerted_at timestamptz
);

alter table public.gemini_calls enable row level security;

revoke all on public.gemini_calls from public, anon, authenticated;
grant all on public.gemini_calls to service_role;
grant select on public.gemini_calls to authenticated;

create policy gemini_calls_admin_select on public.gemini_calls
  for select to authenticated
  using ((select public.is_admin()));

-- Adds 1 to today's count (NZ day). Returns true exactly once per day: on the first call where the
-- count has reached ceil(0.8 * p_budget) and no alert was sent yet. The upsert's row lock is held
-- until the end of the transaction, so concurrent calls cannot both alert.
create function public.record_gemini_call(p_budget integer)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day date := public.nz_today();
  v_calls integer;
  v_alerted timestamptz;
begin
  if p_budget is null or p_budget < 1 then
    raise exception 'budget must be at least 1' using errcode = '22023';
  end if;

  insert into public.gemini_calls as g (day, calls)
  values (v_day, 1)
  on conflict (day) do update set calls = g.calls + 1
  returning g.calls, g.alerted_at into v_calls, v_alerted;

  if v_alerted is null and v_calls >= ceil(0.8 * p_budget) then
    update public.gemini_calls set alerted_at = now() where day = v_day;
    return true;
  end if;
  return false;
end;
$$;

revoke execute on function public.record_gemini_call(integer) from public, anon, authenticated;
grant execute on function public.record_gemini_call(integer) to service_role;
