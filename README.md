# ShefMeetsChef

Recipes, reels and remixes from @shefmeetschef.

## Run it locally

You need Node 22.

```sh
npm install
cp .env.example .env.local   # optional: leave it empty to use sample recipes
npm run dev                  # http://localhost:3000
```

Other commands: `npm test` (unit, component and database tests), `npm run test:e2e` (browser
tests), `npm run check` (everything CI runs).

With no `.env.local` the site runs on the bundled sample recipes, and sign-in and `/admin` show
"not set up yet". To turn them on, copy `.env.example` to `.env.local` and fill in the values.

## Supabase Auth setup

- Enable the Google provider and email (magic link) sign-in in Supabase Auth.
- Under Authentication > URL Configuration, add the callback to the redirect allow-list, for
  every site address you use: `https://<site>/auth/callback**` (and
  `http://localhost:3000/auth/callback**` for local development). Without it Supabase refuses
  the redirect and sign-in fails.
- Also allow deploy previews: `https://*--<site>.netlify.app/**`, and set "Site URL" to your
  production address.

## Deploy (first time)

Do these in order.

1. **Database.** In your Supabase project's SQL editor, run each file in `supabase/migrations`
   in name order (task 1: `20261117...0001` to `...0005`; task 2: `20261118...0001` to `...0006`).
   Already deployed task 1? Run only the new `20261118...` files, in order. Or with the Supabase CLI:
   `supabase link --project-ref <ref>` then `supabase db push`.
2. **Netlify environment variables** (Site configuration > Environment variables), before the
   first real build: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `NEXT_PUBLIC_SITE_URL`, and the server-only keys `GEMINI_API_KEY`, `INSTAGRAM_ACCESS_TOKEN`,
   `YOUTUBE_API_KEY`, `YOUTUBE_CHANNEL_ID`. Never prefix the server-only keys with `NEXT_PUBLIC_`.
   `NEXT_PUBLIC_*` values are baked in at build time, so after changing them use
   "Clear cache and deploy site".
3. **Sign in once** on the live site (this creates your profile), then make yourself admin in the
   SQL editor:

   ```sql
   update public.profiles set is_admin = true
   where id = (select id from auth.users where email = 'you@example.com');
   ```

4. Open `/admin` and press **Import now**. Each run drafts up to 3 posts, to stay inside Gemini's
   free rate limit and Netlify's time limit; press it again for the rest.

Posts whose caption has no recipe, or that Gemini can't turn into a valid recipe, are remembered
and not retried. To retry them:

```sql
delete from public.import_skips;            -- everything
delete from public.import_skips where reason = 'failed';   -- only failed ones
```

## Task 2 features (Ask Shef, outside reels, cookbook)

- **Ask Shef** (on each recipe page) and **Add a reel** (`/add-reel`) need `GEMINI_API_KEY` and
  Supabase. Without them they show "not set up yet".
- Free limits are enforced in the database: 10 Ask Shef questions a day and 5 outside reels a
  month (NZ time), 30 cookbook saves. Outside reels don't count toward the 30 saves.
- Outside reel recipes are private to their owner (404 for everyone else) and never appear in
  search. Owners can delete them from "My reels" in `/cookbook`; deleting doesn't give the reel back.

## Task 3 moderation (remixes)

- **Add `SUPABASE_SERVICE_ROLE_KEY` in Netlify yourself** (Site configuration > Environment
  variables; the value is in Supabase under Project settings > API > `service_role`). It is
  server-only: never prefix it with `NEXT_PUBLIC_` and never put it in the repo. It is used for one
  thing only, applying Gemini's check to a new remix. Without it (or without `GEMINI_API_KEY`) new
  remixes stay "Waiting for a quick check" until you approve them.
- Run the task 3 migrations (`20261119...0001` to `...0008`) in order before deploying.
  `...0005` stops with an error if the migration role cannot bypass row level security on
  storage (it can on a normal Supabase project); if you see that error, tell Claude.
- After deploying, a quick check by hand: as a signed-out visitor, a pending remix's photo link
  must not open, and an approved one must.
- `/admin/remixes` lists remixes waiting for a check and reported remixes, with approve, hide and
  ban. The `/admin` page shows how many are waiting. Three reports from different cooks hide a
  remix until you look at it.

## Task 4 legal pages and settings

- Run `supabase/migrations/20261203000001_account_data.sql` before deploying.
- **Contact email:** add `CONTACT_EMAIL` in Netlify (Site configuration > Environment variables),
  then redeploy. It is shown on `/contact` and the legal pages. Leave it unset and the pages ask
  people to message @shefmeetschef on Instagram instead. A separate address (for example a free
  Cloudflare Email Routing alias) is better than a personal one. For local preview, put it in
  `.env.local`.
- The legal pages (`/privacy`, `/terms`, `/disclaimer`, `/contact`, `/data-deletion`) are drafts
  and say "Draft, not yet reviewed" until you have read them and set `LEGAL_REVIEWED = true` in
  `src/lib/legal.ts`.
- `/settings` lets signed-in cooks download their data as JSON or delete their account. Deleting
  needs `SUPABASE_SERVICE_ROLE_KEY`; without it the page says deletion is not set up yet and points
  to `/contact`. Admins can't delete their own account from the site.

## Task 4 monitoring, analytics and the bot check

Run `supabase/migrations/20261203000006_gemini_calls.sql` before deploying. Every key below is
optional: without it that feature is simply off. Add each one in **Netlify > Site configuration >
Environment variables**, never in the repo. `NEXT_PUBLIC_*` values are baked in at build time, so
after adding or changing one use **Deploys > Trigger deploy > Clear cache and deploy site**.

- **Sentry (errors).** Create a free Sentry project (platform Next.js). Copy the DSN from Project
  settings > Client Keys (DSN) into both `NEXT_PUBLIC_SENTRY_DSN` (browser errors) and `SENTRY_DSN`
  (server errors). No emails, user ids, cookies, request bodies, query strings or private recipe
  names are sent. Optional, for readable stack traces: `SENTRY_AUTH_TOKEN` (Sentry > Settings >
  Auth Tokens), `SENTRY_ORG` and `SENTRY_PROJECT` turn on source map upload during the build.
  To check it works, press **Send a test error** on `/admin`; a test message appears in Sentry.
- **Gemini budget.** `GEMINI_DAILY_BUDGET` (whole number, default 200) is how many Gemini calls a
  day (NZ time) you expect. `/admin` shows "Gemini today: 120 of 200", and when a day passes 80%
  Sentry gets one warning. Counting needs `SUPABASE_SERVICE_ROLE_KEY`.
- **Cloudflare Web Analytics (cookieless).** Cloudflare dashboard > Web Analytics > Add a site,
  then copy the `token` from the JS snippet into `NEXT_PUBLIC_CF_ANALYTICS_TOKEN`. It loads only
  when a visit starts on a public page (home, recipes, remixes, challenges, legal pages), never on
  the cookbook, settings, admin, sign-in or private reel recipes.
- **Cloudflare Turnstile (bot check).** Cloudflare dashboard > Turnstile > Add widget, mode
  "Managed", hostname = your site's domain. Put the site key in `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
  and the secret key in `TURNSTILE_SECRET_KEY` (server-only). It is on only when both are set; then
  the email sign-in link, posting a remix and adding a reel each need the check, verified on the
  server. The server also checks the token was made on the hostname of `NEXT_PUBLIC_SITE_URL`.
  **Deploy previews** run on another hostname (and Cloudflare's test keys don't report yours),
  so a preview with the production keys and site URL would refuse every check. Either leave the
  two Turnstile keys unset for the "Deploy previews" and "Branch deploys" contexts (Netlify lets
  you set a value per deploy context; leave them empty there), or give those contexts their own
  `NEXT_PUBLIC_SITE_URL` and add the preview domain to the widget's hostnames.
- **Uptime (UptimeRobot).** `/api/health` answers `{"status":"ok"}` with no secrets and no
  database call. On uptimerobot.com (free) choose Add New Monitor > HTTP(s), URL
  `https://<your-site>/api/health`, interval 5 minutes, and add your email as the alert contact.
- **Sign-in emails (Resend SMTP, recommended).** Supabase's built-in email sends only a few
  sign-in links an hour. For more, create a free Resend account, verify your domain, create an
  API key, and in Supabase > Authentication > Emails > SMTP Settings turn on custom SMTP with host
  `smtp.resend.com`, port 465, user `resend` and the API key as the password.
  Email sign-in links are now requested by the site's server (after the Turnstile check), not by
  the browser, so Supabase's per-IP auth rate limits count Netlify's server IP, shared by all
  visitors, rather than each visitor's own. Turnstile keeps bots out of that shared allowance; if
  real visitors hit the limit, raise it in Supabase > Authentication > Rate Limits.

## Task 4 scheduled jobs and backups

Run `supabase/migrations/20261203000003_instagram_token_and_jobs.sql` and
`supabase/migrations/20261203000004_orphan_photos.sql` before deploying.

**Daily job.** Once a day `.github/workflows/daily.yml` calls `POST /api/cron/import` (up to 3
times while posts remain, 2 Gemini parses per call) and then `POST /api/cron/cleanup`. The import
refreshes the Instagram token when it has under 10 days left and saves it in the database (only
the server can read it), so you no longer need to paste a new token every 60 days. The cleanup
removes remix photos that no remix has used for 24 hours. `/admin` shows when each job last ran and
when the Instagram token expires, with a warning if a run failed or the token is about to expire.
To set it up:

1. Make a random value of 32+ characters (for example from your password manager).
2. Netlify > Site configuration > Environment variables: add it as `CRON_SECRET`, then redeploy.
   `SUPABASE_SERVICE_ROLE_KEY` must be set too.
3. GitHub > the repo > Settings > Secrets and variables > Actions:
   - **Secrets** tab: `CRON_SECRET` (the same value).
   - **Variables** tab (not a secret): `SITE_URL`, e.g. `https://shefmeetschef.netlify.app`.
4. Actions > Daily jobs > **Run workflow** once, then check `/admin` > Scheduled jobs.

Without `CRON_SECRET` or `SITE_URL` the workflow skips with a notice.

GitHub pauses scheduled workflows in a public repo after 60 days without repository activity (no
commits; unmerged Dependabot PRs do not count). That can stop both **Daily jobs** and **Nightly
backup**. `/admin` warns when the import has not succeeded for 3 days. To turn a workflow back on,
go to GitHub > Actions > pick Daily jobs (or Nightly backup) > **Enable workflow**.

**Nightly backup.** `.github/workflows/backup.yml` runs `scripts/backup.sh`: `pg_dump` (version 17)
is piped straight into `gpg` (AES256, your passphrase), and only the encrypted `.dump.gpg` is kept
as a workflow artifact for 30 days. Add on the GitHub **Secrets** tab:

- `SUPABASE_DB_URL`: Supabase > Connect > **Session pooler** connection string, with your database
  password filled in.
- `BACKUP_PASSPHRASE`: 32+ random characters. **Keep a copy in your password manager**: without it
  the backups cannot be read.

Then Actions > Nightly backup > **Run workflow** once and check the run has a `db-backup-…`
artifact. Photos are not in the backup (only their database rows). How to restore:
[docs/backup-restore.md](docs/backup-restore.md).

**Dependabot** (`.github/dependabot.yml`) opens weekly pull requests for npm packages and GitHub
Actions, with minor and patch updates grouped into one PR each.
