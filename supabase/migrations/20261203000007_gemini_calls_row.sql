-- Task 4 review: record_gemini_call returns one row (alert, day, calls), so the app's Sentry
-- warning reports the NZ day and the real count the database used, instead of recomputing them.
-- Same rules as 20261203000006: security definer, search_path = '', 22023 for a budget below 1,
-- alert exactly once per NZ day when calls >= ceil(0.8 * p_budget), service_role only.
-- A changed return type needs drop and create, which also drops the grants: they are set again.

drop function public.record_gemini_call(integer);

create function public.record_gemini_call(p_budget integer)
returns table (alert boolean, day date, calls integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day date := public.nz_today();
  v_calls integer;
  v_alerted timestamptz;
  v_alert boolean := false;
begin
  if p_budget is null or p_budget < 1 then
    raise exception 'budget must be at least 1' using errcode = '22023';
  end if;

  -- The output columns (alert, day, calls) are plpgsql variables too, so every column reference
  -- here is qualified and the conflict target names the primary key constraint.
  insert into public.gemini_calls as g (day, calls)
  values (v_day, 1)
  on conflict on constraint gemini_calls_pkey do update set calls = g.calls + 1
  returning g.calls, g.alerted_at into v_calls, v_alerted;

  -- The upsert's row lock is held until the end of the transaction, so only one call alerts.
  if v_alerted is null and v_calls >= ceil(0.8 * p_budget) then
    update public.gemini_calls as g set alerted_at = now() where g.day = v_day;
    v_alert := true;
  end if;

  return query select v_alert, v_day, v_calls;
end;
$$;

revoke execute on function public.record_gemini_call(integer) from public, anon, authenticated;
grant execute on function public.record_gemini_call(integer) to service_role;
