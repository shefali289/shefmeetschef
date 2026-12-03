# Restoring a database backup

The nightly workflow (`.github/workflows/backup.yml`, script `scripts/backup.sh`) keeps an
encrypted `pg_dump` (custom format) of the Supabase database as a workflow artifact for 30 days.
These steps restore one into a **new, empty** Supabase project. Practise once on a free scratch
project before you ever need it for real.

What the backup holds: every table (recipes, profiles, remixes, saves, auth users and so on).
What it does **not** hold: the photos themselves (Storage files). Only their rows are in the dump.

You need: the `BACKUP_PASSPHRASE` from your password manager, `gpg`, and PostgreSQL 17 client tools
(`pg_restore`, `psql`). On a Mac: `brew install gnupg postgresql@17`.

## 1. Download and decrypt

1. GitHub > the repo > Actions > **Nightly backup** > pick a green run > Artifacts >
   `db-backup-…`. You get a zip holding one `shefmeetschef-<date>.dump.gpg`.
2. Unzip it, then decrypt it. gpg asks for the passphrase, so it is never typed on the command line:

   ```sh
   unzip db-backup-*.zip
   gpg --decrypt --output shefmeetschef.dump shefmeetschef-*.dump.gpg
   ```

3. Check it is readable: `pg_restore --list shefmeetschef.dump | head`.

The decrypted `.dump` is plaintext with everyone's data in it. Keep it on your own machine only,
and delete it (and the zip) when you are done.

## 2. Make the new project's schema

1. Create a new Supabase project (Postgres 17). Note its database password.
2. Run every file in `supabase/migrations` in order, either with the Supabase CLI
   (`supabase link --project-ref <ref>` then `supabase db push`) or by pasting each file into the
   SQL editor, oldest first.

The migrations make the tables, RLS policies, functions and storage buckets. The backup then only
fills in the data, which avoids clashes with Supabase's own schemas.

## 3. Restore the data

Copy the new project's **Session pooler** connection string (Supabase > Connect) into a shell
variable without it landing in your history, for example `read -rs NEW_DB_URL` and paste.

First turn the dump into three plain SQL files (data only, no tables or functions, which the
migrations already made). Nothing touches the database yet:

```sh
pg_restore --data-only --no-owner --no-privileges --schema=auth --table=users --table=identities \
  --file=restore-auth.sql shefmeetschef.dump
pg_restore --data-only --no-owner --no-privileges --schema=public --file=restore-public.sql shefmeetschef.dump
pg_restore --data-only --no-owner --no-privileges --schema=storage --table=objects \
  --file=restore-storage.sql shefmeetschef.dump
```

Then load all three in **one transaction**. Auth users go first, because profiles and everything
else point at them. `SET session_replication_role = replica` turns off triggers (so the profile
trigger does not make duplicate rows) and foreign key checks for this session only:

```sh
psql --single-transaction -v ON_ERROR_STOP=1 -c "SET session_replication_role = replica" \
  -f restore-auth.sql -f restore-public.sql -f restore-storage.sql "$NEW_DB_URL"
```

If psql reports any error, the whole restore was rolled back: nothing was kept, and the new
project is as empty as before. Do not try to work around it. Stop and ask for help, with the
error message (it holds no passwords).

The storage file holds only the photos' metadata. Upload the photo files separately if you still
have them.

## 4. Check the row counts

Run this in the SQL editor of **both** the old project (if it is still up) and the restored one.
The numbers should match the day of the backup:

```sql
select 'recipes' as t, count(*) from public.recipes
union all select 'profiles', count(*) from public.profiles
union all select 'remixes', count(*) from public.remixes
union all select 'saves', count(*) from public.saves
union all select 'folders', count(*) from public.folders
union all select 'likes', count(*) from public.likes
union all select 'auth users', count(*) from auth.users;
```

## 5. Point the site at the restored project

1. Netlify > Site configuration > Environment variables: change `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to the new project's values,
   then **Clear cache and deploy site**.
2. Supabase > Authentication: set the Site URL, redirect URLs, Google sign-in and SMTP again
   (see the README), because those settings are not in the database.
3. GitHub > Settings > Secrets and variables > Actions: update `SUPABASE_DB_URL` to the new
   project's Session pooler string so the nightly backups continue.
4. Delete the decrypted `.dump` file and the three `restore-*.sql` files, because they hold everyone's data in plain text.

Signed-in visitors have to sign in again. The Instagram token is restored with the data, and the
next daily job refreshes it when it is due.
