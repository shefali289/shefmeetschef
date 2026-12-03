-- Task 4, slice A: download and delete your own data.
-- * export_my_data: security invoker, so RLS still applies. Every query also filters on
--   auth.uid(), because admins can read everyone's rows through RLS and must still only get
--   their own. Leaves out who liked or reported the caller's remixes and who banned them.
-- * prepare_account_deletion: security definer, acts on auth.uid() only. Deletes the caller's
--   outside recipes and remixes (recipes.owner_id is "set null", so they would otherwise be left
--   behind) and returns their remix-photos object names, which the server removes through the
--   Storage API before deleting the auth user. Refuses admins so the site always keeps one.
-- Both pin search_path = '' and are executable by authenticated only.

create function public.export_my_data()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'sign in to export your data' using errcode = '28000';
  end if;

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'name', p.name, 'avatar_url', p.avatar_url, 'diet_prefs', p.diet_prefs,
        'plan', p.plan, 'created_at', p.created_at
      )
      from public.profiles p where p.id = v_uid
    ),
    'folders', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'created_at', f.created_at) order by f.created_at)
      from public.folders f where f.user_id = v_uid
    ), '[]'::jsonb),
    -- left join: a saved recipe the caller can no longer read keeps its row, without its title
    'saves', coalesce((
      select jsonb_agg(jsonb_build_object(
        'recipe_slug', r.slug, 'recipe_title', r.title, 'folder_id', s.folder_id, 'created_at', s.created_at
      ) order by s.created_at)
      from public.saves s left join public.recipes r on r.id = s.recipe_id
      where s.user_id = v_uid
    ), '[]'::jsonb),
    'outside_recipes', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at)
      from public.recipes r where r.source = 'outside' and r.owner_id = v_uid
    ), '[]'::jsonb),
    'remixes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'recipe_slug', r.slug, 'changes', m.changes, 'photo_path', m.photo_path, 'status', m.status,
        'challenge_id', m.challenge_id, 'ai_verdict', m.ai_verdict, 'ai_reason', m.ai_reason,
        'hidden_by', m.hidden_by, 'created_at', m.created_at
      ) order by m.created_at)
      from public.remixes m left join public.recipes r on r.id = m.recipe_id
      where m.user_id = v_uid
    ), '[]'::jsonb),
    'likes', coalesce((
      select jsonb_agg(jsonb_build_object('remix_id', l.remix_id, 'created_at', l.created_at) order by l.created_at)
      from public.likes l where l.user_id = v_uid
    ), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object('remix_id', rr.remix_id, 'reason', rr.reason, 'created_at', rr.created_at)
        order by rr.created_at)
      from public.remix_reports rr where rr.user_id = v_uid
    ), '[]'::jsonb),
    'usage', coalesce((
      select jsonb_agg(jsonb_build_object('kind', u.kind, 'period', u.period, 'count', u.count) order by u.period, u.kind)
      from public.usage u where u.user_id = v_uid
    ), '[]'::jsonb),
    'ban', (
      select jsonb_build_object('reason', b.reason, 'created_at', b.created_at)
      from public.bans b where b.user_id = v_uid
    )
  );
end;
$$;

revoke execute on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

create function public.prepare_account_deletion()
returns setof text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'sign in to delete your account' using errcode = '28000';
  end if;
  if public.is_admin() then
    raise exception 'admins_cannot_self_delete' using errcode = 'SMA01';
  end if;

  delete from public.recipes where source = 'outside' and owner_id = v_uid;
  -- likes and reports on these remixes cascade; a challenge winner is set to null
  delete from public.remixes where user_id = v_uid;

  return query
    select o.name from storage.objects o
    where o.bucket_id = 'remix-photos' and o.name like v_uid::text || '/%'
    order by o.name;
end;
$$;

revoke execute on function public.prepare_account_deletion() from public, anon;
grant execute on function public.prepare_account_deletion() to authenticated;
