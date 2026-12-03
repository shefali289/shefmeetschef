-- Task 4, slice E: remix photos that no remix uses, for the daily cleanup job.
-- Returns 'remix-photos' object names older than p_older_than that no public.remixes.photo_path
-- uses (whatever the remix's status), oldest first. The job then removes them through the Storage
-- API. p_limit is clamped to 1..1000 (null means 500). Service role only.

create function public.orphan_remix_photos(
  p_older_than interval default '24 hours',
  p_limit integer default 500
)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'remix-photos'
    and o.created_at < now() - coalesce(p_older_than, interval '24 hours')
    and not exists (select 1 from public.remixes r where r.photo_path = o.name)
  order by o.created_at, o.name
  limit greatest(1, least(1000, coalesce(p_limit, 500)));
$$;

revoke execute on function public.orphan_remix_photos(interval, integer) from public, anon, authenticated;
grant execute on function public.orphan_remix_photos(interval, integer) to service_role;
