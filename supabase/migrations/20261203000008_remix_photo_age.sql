-- Task 4, slice E review: close the race between the 24-hour orphan cleanup and a remix posted
-- with an old upload.
-- * remixes_before_insert also requires the photo to have been uploaded within the last 12 hours,
--   well inside the cleanup's 24 hours. An older photo is refused like a missing one, before any
--   usage is spent. Everything else is as in 20261119000006 (challenge selection included).
-- * orphan_remix_photos never looks at anything newer than 24 hours, whatever p_older_than says,
--   and lists only names shaped <uuid>/<uuid>.(jpg|png|webp), the names the remix form uploads.

create or replace function public.remixes_before_insert() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  new.status := 'pending';
  new.created_at := now();
  new.updated_at := now();
  new.challenge_id := (
    select c.id from public.challenges c
    where c.base_recipe_id = new.recipe_id
      and public.nz_today() between c.starts_on and c.ends_on
    order by c.starts_on desc
    limit 1
  );

  if new.photo_path is null or not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'remix-photos'
      and o.name = new.photo_path
      and o.created_at > now() - interval '12 hours'
  ) then
    raise exception 'remix photo not found' using errcode = '23503';
  end if;

  perform public.consume_usage('remix', public.usage_cap('remix'));
  return new;
end;
$$;

-- Same signature, so the service_role-only grants from 20261203000004 stay as they are.
create or replace function public.orphan_remix_photos(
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
    and o.created_at < now() - greatest(coalesce(p_older_than, interval '24 hours'), interval '24 hours')
    and o.name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    and not exists (select 1 from public.remixes r where r.photo_path = o.name)
  order by o.created_at, o.name
  limit greatest(1, least(1000, coalesce(p_limit, 500)));
$$;

revoke execute on function public.orphan_remix_photos(interval, integer) from public, anon, authenticated;
grant execute on function public.orphan_remix_photos(interval, integer) to service_role;
