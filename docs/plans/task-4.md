# Plan: Task 4, launch ready

Written by the planner agent from `docs/tasks/task-4.md`. Build order: A, B, C, D, E. Each slice can be
released on its own. Every new outside service is off when its key is missing, and the site still
builds and runs.

## Goal
Make ShefMeetsChef safe to launch publicly: draft legal pages, a settings page where people download or
delete everything about them, a sitemap and robots, share cards, an offline-capable PWA, and monitoring
(Sentry, Gemini budget alert, cookieless analytics, uptime). Run the daily import, Instagram token
refresh, photo cleanup and encrypted backups from GitHub Actions, and add a bot check (Turnstile) on
sign-in, remix posting and add-reel. None of this changes the look of the site or weakens RLS.

## Findings from the existing code (the plan depends on these)
- `recipes.owner_id` is `on delete set null`. Deleting an auth user cascades through `profiles` to
  folders, saves, remixes, likes, usage, bans and remix_reports, but **leaves their outside recipes
  behind with no owner**. Account deletion has to delete them first.
- No cascade removes Storage objects, and Supabase refuses direct SQL deletes on `storage.objects`
  (they have to go through the Storage API). Remix photos have to be removed through the API before
  the auth user is deleted. Task 3's restrictive `shef_remix_photos_no_delete_in_use` refuses to delete
  a photo that a remix still uses, so the remix rows have to go first.
- Admins read every profile, remix, report, ban and outside recipe through RLS. A data export built from
  the admin's session with no explicit filter would include other people's data. The export has to
  filter on `auth.uid()` in every query, and a test has to run it as an admin.
- `importNow` reads `INSTAGRAM_ACCESS_TOKEN` from the env. Once the daily job refreshes the token, the env
  value still expires 60 days after it was made. The admin button and the cron job must both read the
  stored token, and fall back to the env only when no token is stored.
- `fetchInstagramMedia` puts `access_token` in the URL query. Sentry's fetch breadcrumbs and error
  messages could carry it, so the scrubber has to remove query strings and redact `access_token=`.
- `SignInForm` sends the magic link straight from the browser to Supabase (`signInWithOtp`), so our
  server never sees the request and cannot check a Turnstile token. Slice D moves the email link into a
  server action. Google OAuth is unchanged.
- `src/lib/supabase/service.ts` is the only service-role module, and it holds one call
  (`apply_ai_verdict`). Task 4 needs four more narrow service-role uses: deleting the auth user, counting
  Gemini calls, the cron import (it has no user session), and the photo cleanup.
- Once Supabase is configured, every page renders per request with `Cache-Control: private, no-store`
  (task 1 "As built"), and signed-in renders hold per-user content: the save state, your own pending
  remixes, and signed photo URLs. The service worker therefore cannot cache whatever the browser shows.
  It caches its own copy of the page, fetched with no cookies.
- The middleware matcher runs on `/api/*` and `/sw.js`, and calls `auth.getUser()`. It skips `.txt` and
  `.xml`, so `robots.txt` and `sitemap.xml` are already excluded.
- There is no page for a single remix (`/remixes` filters by recipe or challenge only). Since slice C,
  `remix_feed` can read one remix by `p_remix_id`.
- Remix photos are normally JPEG or PNG (`prepare-photo` re-encodes them), but WebP originals are allowed
  through. `next/og` cannot draw WebP.
- On the free tier, Supabase's direct database host only has an IPv6 address, and GitHub-hosted runners
  only have IPv4. The backup has to use the **Session pooler** connection string (port 5432).
- Playwright runs `next start` (a production build), so a registered service worker would carry over
  from one test to the next. `vitest.config.mts` only includes `src/**` and `tests/db/**`.
- Sample recipes have `cover_image_url: null`. Lighthouse CI runs with no Supabase keys, so it checks
  the static sample site. Production renders per request and also loads Sentry, Turnstile and the
  analytics script.
- The Gemini free tier allows Google to use prompts and uploads to improve its products, and people may
  review them. The privacy policy has to say so (see open questions).

## Decisions (defaults, Shefali may change)
- **One small factory for the service-role client.** `src/lib/supabase/service-client.ts` (server-only)
  returns a client, or `null` when `SUPABASE_SERVICE_ROLE_KEY` is missing. A guard test lists the only
  modules allowed to import it: `service.ts` (AI verdict), `service-account.ts` (delete the auth user),
  `monitoring/gemini-usage.ts` (count calls) and `cron/*` (jobs). Each of those exports functions only,
  never a client.
- **Account deletion runs on the server, in this order:**
  1. Typed confirmation ("delete my account").
  2. The user is read with `getUser()` (verified by Supabase Auth).
  3. `prepare_account_deletion()` runs with the user's own client. It deletes their outside recipes and
     remixes and returns their photo names.
  4. The photos are removed with the user's own client (storage RLS limits this to their own folder),
     then the server checks the folder is empty.
  5. Only then does the service role call `auth.admin.deleteUser(<verified id>)`, and the cascade removes
     everything else.
  6. The user is signed out and sent to `/goodbye`.

  A failure at any step stops before the auth user is deleted and says "try again". Admins cannot delete
  their own account from the site, so the site is never left without an admin.
- **The export is one security invoker function**, `export_my_data()`. RLS applies, and every query is
  also filtered on `auth.uid()`. It includes the user's own reports, but never reports against them, who
  liked their remixes, or who banned them. The server adds the email from the verified session and
  1-hour signed links to their own photos.
- **The service worker is plain JavaScript (`public/sw.js`), with no new dependency.** It is tested by
  running it in `node:vm` with fake `caches` and `fetch`. It only caches same-origin GET requests and
  public `recipe-images`. Recipe pages are cached as a copy it fetches itself with
  `credentials: "omit"`, so only the anonymous public page is stored. Private paths, outside recipes,
  signed URLs, RSC requests and the API are never cached. Signing out and deleting the account clear
  every cache.
- **The Gemini count is kept in Postgres, and only the service role writes it.** The app passes
  `geminiFetch` (a wrapper around `fetch`) to the three Gemini modules, which already accept a `fetch`
  option. The wrapper records each call to `generativelanguage.googleapis.com` through
  `record_gemini_call(p_budget)`. That function returns true exactly once per NZ day, when the count
  reaches 80% of the budget, and the app then logs one Sentry warning. Recording never blocks or fails a
  Gemini call. Users cannot call the function, so they cannot pad the count or use up the one-time alert.
- **Cron routes check `Authorization: Bearer <CRON_SECRET>` in constant time.** Both values are hashed
  with SHA-256 and compared with `crypto.timingSafeEqual` on the two 32-byte digests, so the comparison
  never stops early on length. A missing secret, or one shorter than 32 characters, turns the routes off
  (503). The routes are POST-only, `no-store`, and return counts only.
- **The cron import is split into short calls** (2 Gemini parses each, to stay inside the Netlify
  function time limit). The workflow calls it up to 3 times while `remaining > 0`, then calls the
  cleanup route.
- **Turnstile is on only when both `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set.**
  Once it is on, a missing or failed token, or a network error reaching Cloudflare, refuses the request
  (it fails closed). Siteverify also checks the `action` and the `hostname`.
- **Analytics:** the Cloudflare beacon uses `spa: false`, and a client component renders it only when
  the first page loaded is on the public allow-list. Client-side navigation to private pages is never
  reported.
- **Share:** the story PNG is drawn by `next/og` with fonts bundled in the repo, and pictures are fetched
  only from the Supabase project host or the site's own origin. A new `/remixes/[id]` page shows one
  approved remix. It is `noindex` and not in the sitemap.
- **Legal pages are visible drafts.** `src/lib/legal.ts` holds `LEGAL_REVIEWED = false`, and while it is
  false each page shows "Draft, not yet reviewed. Last updated <date>." Shefali flips the flag after
  reading them. The pages are written plainly and say they are not legal advice.
- The sitemap has home, `/recipes`, live Shef recipes, `/challenges` and each challenge page, and the
  five legal pages. It does not list `/remixes`, `/remixes/[id]` or anything private.

## Slice A: Legal pages, privacy and the settings page (download and delete)
Afterwards: the footer links to `/privacy`, `/terms`, `/disclaimer`, `/contact` and `/data-deletion`,
and the sign-in page shows the consent line. Signed-in users open `/settings` from the header. There they
can download all their data as JSON, or delete their account after confirming inline, and are then taken
to `/goodbye`. Without Supabase, `/settings` says "not set up yet". Without the service key it says
deletion is not set up yet and points to `/contact`.

New migration: `supabase/migrations/20261203000001_account_data.sql`
- `export_my_data() returns jsonb`: security **invoker**, `search_path = ''`. It raises `28000` when
  there is no `auth.uid()`. Every subquery filters on `auth.uid()` explicitly. It returns the keys
  `profile` (name, avatar_url, diet_prefs, plan, created_at), `folders`, `saves` (with recipe slug and
  title), `outside_recipes` (all columns), `remixes` (recipe slug, changes, photo_path, status,
  challenge_id, ai_verdict, ai_reason, hidden_by, created_at), `likes` (remix_id, created_at), `reports`
  (remix_id, reason, created_at) and `usage` (kind, period, count). It also returns `ban` (reason and
  created_at only, never `banned_by`). Execute is granted to `authenticated` only.
- `prepare_account_deletion() returns setof text`: security definer, `search_path = ''`, `auth.uid()`
  only. It raises `28000` when signed out and `SMA01 admins_cannot_self_delete` for admins. It deletes
  `recipes where source = 'outside' and owner_id = uid`, then `remixes where user_id = uid` (likes and
  reports on those remixes cascade, and a challenge winner is cleared). It returns
  `storage.objects.name` for `bucket_id = 'remix-photos' and name like uid || '/%'`. Public and anon
  execute are revoked, and execute is granted to `authenticated`.

Acceptance criteria and tests:
- [ ] Migrations are append-only. `tests/db/migrations.test.ts` (extend): "task 3 migrations are
  unchanged (append-only)" (sha256 of the eight 20261119 files); "task 4 migrations apply in order after
  20261119000008" (a task 3 database upgrades cleanly).
- [ ] Export. `tests/db/account-data.test.ts`: "export_my_data returns the caller's profile, folders,
  saves, outside recipes, remixes, likes, reports, usage and ban"; "export_my_data never includes another
  user's rows, even when called by an admin"; "export_my_data leaves out who liked or reported the
  caller's remixes and who banned them"; "anon cannot execute export_my_data or
  prepare_account_deletion".
- [ ] Deletion data. `tests/db/account-data.test.ts`: "prepare_account_deletion deletes the caller's
  outside recipes and remixes and returns their remix-photos object names"; "prepare_account_deletion
  never touches another user's rows or photos"; "prepare_account_deletion refuses admins with SMA01";
  "after prepare the owner can delete their photos through storage RLS"; "after prepare and deleting the
  auth user, no public row references the user" (sweeps every foreign key column that points to
  `profiles`); "deleting a user who won a challenge keeps the challenge and clears the winner".
- [ ] Contact email from the env. `src/lib/legal.test.ts`: "contactEmail reads CONTACT_EMAIL and accepts
  only a valid address"; "contactEmail is null when unset"; "LEGAL_PAGES lists the five paths and titles
  in footer order". `src/lib/env.task4.test.ts`: "no email address is hard-coded in src/app or
  src/components".
- [ ] Legal pages. `src/app/privacy/page.test.tsx`: "names what is stored, where (Supabase in Sydney,
  Gemini in the US, Netlify, Cloudflare, Sentry) and why"; "says analytics are cookieless, so there is
  no cookie banner, and the only cookies are for sign-in"; "says the minimum age is 16"; "explains
  download and delete in Settings, and that backups are kept for 30 days"; "says Google may use Gemini
  free-tier content to improve its products"; "names the NZ Privacy Commissioner and GDPR rights";
  "shows the draft note while LEGAL_REVIEWED is false". `src/app/terms/page.test.tsx`: "users agree
  Shef may feature their remix in a reel with credit"; "outside reels store only recipe facts and the
  link, never the video"; "explains how takedowns work and links to /contact"; "lists the community
  rules"; "minimum age 16". `src/app/disclaimer/page.test.tsx`: "allergy and health warning, check
  labels, AI answers can be wrong". `src/app/contact/page.test.tsx`: "shows a mailto link from
  CONTACT_EMAIL for takedowns and privacy"; "without CONTACT_EMAIL shows the Instagram fallback and no
  email". `src/app/data-deletion/page.test.tsx`: "explains deleting in Settings or by email, what is
  removed, and that visitors never sign in with Instagram". Each page test also checks "has a single h1
  and a canonical URL".
- [ ] Footer and sign-in. `src/components/brand/SiteFooter.legal.test.tsx`: "links to privacy, terms,
  disclaimer, contact and data deletion with 44px targets". `src/app/sign-in/page.legal.test.tsx`:
  "says By signing in you agree to the Terms and Privacy policy, and confirm you are 16 or over, with
  links to both". `src/components/HeaderAuth.settings.test.tsx`: "shows Settings when signed in";
  "hides it when signed out or not configured".
- [ ] Export download. `src/lib/account/export.test.ts` (injected deps): "calls export_my_data with the
  user's client and adds the verified email and exported_at"; "adds 1-hour signed links only for photo
  paths inside the user's folder"; "an rpc error throws". `src/app/settings/export/route.test.ts`:
  "signed-out redirects to sign-in with next /settings"; "not configured is 404"; "returns JSON as an
  attachment named shefmeetschef-data-<NZ date>.json"; "sends Cache-Control no-store, private and
  X-Content-Type-Options nosniff".
- [ ] Deletion flow. `src/lib/account/delete-account.test.ts` (injected deps): "refuses without the exact
  confirmation phrase and calls nothing"; "runs prepare, removes photos, checks the folder is empty, then
  deletes the auth user, in that order"; "removes photos in batches of 100 and only names inside the
  user's folder"; "stops before deleting the auth user when any step fails and says try again"; "admins
  get the friendly can't-delete message"; "deletes the auth user with the verified session id, never a
  form value". `src/lib/supabase/service-account.test.ts`: "returns not-configured without
  SUPABASE_SERVICE_ROLE_KEY"; "deleteAuthUser validates the uuid and calls only auth.admin.deleteUser";
  "exports no raw client". `src/app/settings/actions.test.ts`: "deleteAccountAction uses
  requireUserClient and the verified user id"; "signed-out redirects to sign-in"; "without the service
  key says deletion is not set up yet and links to /contact"; "on success signs out and redirects to
  /goodbye".
- [ ] UI. `src/app/settings/page.test.tsx`: "signed-out redirects to sign-in with next /settings"; "not
  configured shows not set up yet"; "shows Download my data and Delete my account"; "page is noindex".
  `src/app/settings/DeleteAccountForm.test.tsx`: "Delete my account opens an inline confirmation with a
  labelled text field"; "the confirm button stays disabled until the phrase is typed"; "focus moves to
  the confirmation heading and Cancel returns it"; "errors are announced (role=alert)"; "44px targets".
  `src/app/goodbye/page.test.tsx`: "says the account and photos are deleted"; "page is noindex".
- [ ] Guards. `src/lib/env.task4.test.ts`: "only service.ts, service-account.ts, monitoring/gemini-usage.ts
  and cron/* import service-client"; "account/*, service-client and service-account import server-only
  and no client component imports them".
- [ ] E2E (no env). `tests/e2e/legal.spec.ts`: "footer links reach each legal page by keyboard";
  "/settings shows not set up yet without Supabase". `tests/e2e/a11y.spec.ts` (new,
  `@axe-core/playwright`, tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa): "no violations on /,
  /recipes, /recipes/masala-chai, /privacy, /terms, /disclaimer, /contact, /data-deletion, /sign-in and
  /settings".

Files: the migration, `src/lib/legal.ts`, `src/app/{privacy,terms,disclaimer,contact,data-deletion,
goodbye}/page.tsx`, `src/components/legal/{LegalPage,DraftNote}.tsx`,
`src/app/settings/{page,actions,DeleteAccountForm}.tsx|ts`, `src/app/settings/export/route.ts`,
`src/lib/account/{export,delete-account}.ts`, `src/lib/supabase/{service-client,service-account}.ts`,
`src/lib/supabase/service.ts` (now uses the factory), `src/components/brand/SiteFooter.tsx`,
`src/app/sign-in/page.tsx`, `src/components/HeaderAuth.tsx`, `src/lib/types.ts`, `.env.example`
(`CONTACT_EMAIL`), `README.md`, `package.json` (`@axe-core/playwright`). Reuse `requireUserClient`,
`safeNext`, `ConfirmDelete` patterns, `CookbookAnnouncer`.

## Slice B: Sitemap, robots, share cards and Lighthouse CI
Afterwards: search engines get `sitemap.xml` and `robots.txt`. Recipe pages and approved remixes have a
Share button. It shares a 1080x1920 story image (photo, title, wordmark, @shefmeetschef) through the Web
Share API, or shares the link, or copies the link, and also offers the image as a download. CI fails if
Lighthouse scores drop below the brief's thresholds.

Acceptance criteria and tests:
- [ ] Sitemap. `src/app/sitemap.test.ts`: "lists home, /recipes, every live Shef recipe, /challenges and
  each challenge, and the five legal pages as absolute URLs on NEXT_PUBLIC_SITE_URL"; "never lists an
  outside or draft recipe, even if the loader returns one"; "never lists /remixes, /remixes/<id>,
  /admin, /settings, /cookbook, /add-reel, /sign-in or /goodbye"; "without Supabase uses the sample
  recipes and skips challenge pages"; "a failed challenge lookup still returns the rest";
  "lastModified comes from updated_at or published_at".
- [ ] Robots. `src/app/robots.test.ts`: "disallows /admin, /settings, /add-reel, /cookbook, /api/ and
  /auth/"; "allows everything else and names the sitemap on NEXT_PUBLIC_SITE_URL".
- [ ] Story drawing (pure). `src/lib/share/story.test.ts`: "allowedImageUrl accepts only https on the
  Supabase project host or the site origin"; "recipe story text is the title, the wordmark and
  @shefmeetschef"; "remix story says <first name>'s remix of <title> and never the changes text";
  "titles are cut at 80 characters with an ellipsis"; "STORY_SIZE is 1080x1920".
  `src/lib/share/fetch-image.test.ts`: "fetches with a 5 second timeout and refuses bodies over 5 MB";
  "accepts JPEG and PNG by magic bytes; WebP and anything else returns null so the card is drawn without
  a photo".
- [ ] Story routes. `src/app/recipes/[slug]/story/route.test.ts`: "returns a 1080x1920 PNG for a live
  Shef recipe"; "404 for outside, draft, unknown or invalid slugs"; "a cover on another host is not
  fetched"; "Cache-Control public with s-maxage 3600". `src/app/remixes/[id]/story/route.test.ts`:
  "reads the remix through remix_feed with the cookie-free public client"; "404 for pending, hidden,
  banned-author or non-uuid ids"; "signs the photo with the public client (storage RLS allows only
  approved photos)"; "Cache-Control s-maxage 300".
- [ ] Remix page. `src/app/remixes/[id]/page.test.tsx`: "shows an approved remix with its photo alt,
  first name, recipe link and Share"; "404 for anything not public"; "page is noindex";
  "not configured shows not set up yet".
- [ ] Share UI. `src/components/share/ShareButton.test.tsx`: "shares the story file, title and link when
  navigator.canShare accepts files"; "otherwise shares the link"; "otherwise copies the link and
  announces Link copied"; "always offers Download story image"; "labelled button with a 44px target".
  `src/app/recipes/[slug]/page.share.test.tsx`: "Shef recipe shows Share"; "outside recipe has no Share".
  `src/components/remix/RemixCard.share.test.tsx`: "approved public cards show Share for /remixes/<id>";
  "own pending or hidden cards do not".
- [ ] Lighthouse CI config. `tests/ci/lighthouse.test.ts`: "lighthouserc asserts accessibility >= 0.95,
  seo >= 0.95 and best-practices >= 0.90 as errors"; "it checks /, /recipes/masala-chai and /recipes";
  "ci.yml has a lighthouse job that builds and runs lhci autorun with no secrets"; "reports go to the
  filesystem and are uploaded as an artifact, not to public storage". `vitest.config.mts` includes
  `tests/ci/**/*.test.ts`.
- [ ] E2E (no env). `tests/e2e/seo.spec.ts`: "/robots.txt disallows admin, settings, add-reel and
  cookbook and names the sitemap"; "/sitemap.xml lists the sample recipes and legal pages and no private
  paths"; "the masala-chai story image is a 1080x1920 PNG". `tests/e2e/a11y.spec.ts` (extend): "no
  violations on /remixes and /challenges".

Files: `src/app/{sitemap,robots}.ts`, `src/lib/share/{story,fetch-image}.ts`,
`src/app/recipes/[slug]/story/route.tsx`, `src/app/remixes/[id]/{page.tsx,story/route.tsx}`,
`src/components/share/ShareButton.tsx`, `src/assets/fonts/` (Great Vibes and Nunito TTF, OFL licence
files), `src/app/recipes/[slug]/page.tsx`, `src/components/remix/RemixCard.tsx`, `lighthouserc.json`,
`.github/workflows/ci.yml` (lighthouse job), `vitest.config.mts`, `package.json` (`@lhci/cli`). Reuse
`listRecipes`, `listChallenges`, `remix_feed` (`p_remix_id`), `createPublicSupabaseClient`, `siteUrl`,
`LEGAL_PAGES`, `Wordmark` colours.

## Slice C: PWA (installable, offline recipes)
Afterwards: the site can be installed with the brand name, colours and icons. Recipe pages you opened,
or saved to your cookbook on this device, open offline. Pages you never opened show a friendly offline
page. Signing out or deleting the account empties the offline cache.

Service worker rules (`public/sw.js`, versioned cache names):
- It handles only `GET` requests over http(s).
- Same-origin `/_next/static/*` and the font files are served cache-first.
- Navigations are network-first. Offline, it falls back to the cached copy of that recipe, then to
  `/offline`.
- Cached recipe pages are `/recipes/<shef slug>` only. The worker fetches its own copy with
  `credentials: "omit"` and stores that copy, never the response the browser received. It keeps at most
  40 pages and drops the oldest first.
- It never caches:
  - `/admin`, `/settings`, `/api/`, `/auth/`, `/sign-in`, `/cookbook`, `/add-reel`, `/goodbye` or
    `/recipes/*/remix`;
  - `/recipes/reel-*` (outside recipes);
  - any request with an `RSC` header or an `_rsc` query;
  - any non-200 response, or any opaque response (public recipe images are cached only as CORS 200
    responses);
  - any cross-origin request, except `https://*.supabase.co/storage/v1/object/public/recipe-images/*`;
  - any URL containing `/object/sign/` or a `token=` query.
- Messages: `cache-recipe` (validated slug) and `clear-private` (delete every cache).

Acceptance criteria and tests:
- [ ] Manifest and icons. `src/app/manifest.test.ts`: "name ShefMeetsChef, short name, start_url /,
  scope /, display standalone"; "theme colour cocoa and background colour cream from the brand tokens";
  "icons 192 and 512 plus a maskable 512". `src/app/icons/[size]/route.test.ts`: "returns PNGs at 192
  and 512 in brand colours"; "other sizes are 404". `src/app/layout.pwa.test.tsx`: "links the manifest
  and sets theme-color and apple-touch-icon".
- [ ] Service worker. `tests/sw/sw.test.ts` (node environment, runs `public/sw.js` in `node:vm` with fake
  `caches`, `fetch` and `clients`): "install precaches /offline and the app shell"; "activate deletes
  caches from older versions"; "never caches /admin, /settings, /api/, /auth/, /sign-in, /cookbook,
  /add-reel, /goodbye or /recipes/<slug>/remix"; "never caches /recipes/reel-* outside recipes"; "never
  caches cross-origin requests except public recipe-images, and never a signed storage URL";
  "never caches non-GET, RSC or _rsc requests, or non-200 responses"; "a recipe page is fetched again
  with credentials omit and only that anonymous copy is cached"; "navigations are network-first and fall
  back to the cached recipe, then /offline"; "/_next/static is cache-first"; "keeps at most 40 recipe
  pages, dropping the oldest"; "cache-recipe caches only a valid Shef recipe path"; "clear-private
  empties every cache". `vitest.config.mts` includes `tests/sw/**/*.test.ts`.
- [ ] Registration. `src/lib/pwa/register.test.ts`: "registers /sw.js only in production when
  serviceWorker is supported"; "keepOffline posts cache-recipe for the slug"; "clearOfflineCache posts
  clear-private and deletes caches from the page too".
  `src/components/cookbook/SaveButton.pwa.test.tsx`: "after a save succeeds it asks to keep the recipe
  offline". `src/app/cookbook/page.pwa.test.tsx`: "the cookbook asks to keep the user's saved Shef
  recipes offline (at most 30)".
- [ ] Clearing. `src/app/auth/sign-out/route.pwa.test.ts`: "the sign-out redirect sends Clear-Site-Data
  "cache"". `src/app/goodbye/page.pwa.test.tsx`: "clears the offline cache on load".
  `src/components/AuthButton.pwa.test.tsx`: "sign-out also posts clear-private".
- [ ] Offline page and headers. `src/app/offline/page.test.tsx`: "says you're offline and that recipes
  you opened still work"; "links to /recipes"; "page is noindex". `src/next-config.test.ts`: "sw.js is
  served with Cache-Control no-cache, max-age=0 and Content-Type JavaScript". `src/middleware.test.ts`:
  "the matcher skips sw.js, manifest.webmanifest, /icons/ and /api/health".
- [ ] E2E. `playwright.config.ts` sets `serviceWorkers: "block"` by default. `tests/e2e/pwa.spec.ts`
  (`serviceWorkers: "allow"`): "the manifest is linked and served as JSON"; "a recipe opened online opens
  offline"; "an unvisited page offline shows the offline page"; "/settings is never in the cache".
  `tests/e2e/a11y.spec.ts` (extend): "no violations on /offline".

Files: `public/sw.js`, `src/app/manifest.ts`, `src/app/icons/[size]/route.tsx`, `src/app/offline/page.tsx`,
`src/lib/pwa/register.ts`, `src/components/pwa/ServiceWorkerRegister.tsx`, `src/app/layout.tsx`,
`src/components/cookbook/SaveButton.tsx`, `src/app/cookbook/page.tsx` (client helper),
`src/components/AuthButton.tsx`, `src/app/auth/sign-out/route.ts`, `src/app/goodbye/page.tsx`,
`next.config.ts` (headers), `src/middleware.ts`, `playwright.config.ts`, `vitest.config.mts`.

## Slice D: Monitoring, analytics and the bot check
Afterwards:
- When the DSNs are set, Sentry records server and browser errors with no personal data.
- When a day's Gemini calls pass 80% of `GEMINI_DAILY_BUDGET`, one Sentry warning is logged, and `/admin`
  shows "Gemini today: 120 of 200".
- When the token is set, public pages load Cloudflare's cookieless beacon.
- `/api/health` answers UptimeRobot.
- When the Turnstile keys are set, the email sign-in link, posting a remix and adding a reel each need a
  Turnstile token, checked on the server.

New migration: `supabase/migrations/20261203000002_gemini_calls.sql`
- Table `gemini_calls (day date pk, calls integer not null default 0 check >= 0, alerted_at
  timestamptz)`. RLS is on. Nothing is granted to `anon` or `authenticated` except `select` for an admin
  policy. All privileges go to `service_role`.
- `record_gemini_call(p_budget integer) returns boolean`: security definer, `search_path = ''`. It
  raises `22023` when `p_budget < 1`. In one upsert it adds 1 to today's count (NZ day from
  `nz_today()`). Under the same row lock it then sets `alerted_at = now()`, but only when `alerted_at` is
  null and `calls >= ceil(0.8 * p_budget)`, and returns whether it did. Execute is revoked from public,
  anon and authenticated, and granted to `service_role`.

Acceptance criteria and tests:
- [ ] Counter. `tests/db/gemini-calls.test.ts`: "record_gemini_call counts calls per NZ day"; "returns
  true exactly once, on the call that reaches 80% of the budget"; "a new NZ day starts again from zero
  and can alert again"; "a budget below 1 is refused"; "anon, users and admins cannot execute it, and
  service_role can"; "admins read gemini_calls, users and anon cannot, and nobody but service_role
  writes".
- [ ] Scrubbing. `src/lib/monitoring/scrub.test.ts`: "scrubEvent removes user, cookies, request body,
  query strings and every header except user-agent"; "redacts email addresses and access_token=, token=
  and apikey= values in messages and exception values"; "scrubBreadcrumb drops console and ui
  breadcrumbs"; "strips query strings from fetch, xhr and navigation URLs"; "replaces /recipes/reel-<slug>
  with /recipes/reel-[private] in URLs and transaction names".
- [ ] Sentry setup. `src/lib/monitoring/sentry-options.test.ts`: "serverOptions and browserOptions are
  null without their DSN, so Sentry never starts"; "sendDefaultPii false, no tracing (tracesSampleRate unset), no Replay";
  "beforeSend and beforeBreadcrumb are the scrubbers"; "environment comes from CONTEXT on Netlify".
  `src/next-config.sentry.test.ts`: "withSentryConfig is applied with telemetry off and source map
  upload off without SENTRY_AUTH_TOKEN".
- [ ] Gemini budget. `src/lib/monitoring/gemini-usage.test.ts`: "geminiFetch records only requests to
  generativelanguage.googleapis.com"; "records through record_gemini_call with GEMINI_DAILY_BUDGET,
  default 200 when unset or invalid"; "logs one Sentry warning with day, calls and budget when the
  record returns true"; "a failed or slow record (over 1.5 s) never fails or delays the Gemini call";
  "without the service key nothing is recorded and the call still runs".
  `src/lib/monitoring/gemini-wiring.test.ts`: "every call to parseCaption, askShef and moderateRemix in
  src/app passes geminiFetch, never the global fetch". `src/app/admin/page.gemini.test.tsx`: "shows
  Gemini today: <calls> of <budget>"; "shows nothing when the read fails".
- [ ] Analytics. `src/lib/analytics/paths.test.ts`: "tracks /, /recipes, Shef recipe pages, /remixes,
  /remixes/<id>, /challenges, challenge pages and the legal pages"; "never tracks /admin, /settings,
  /cookbook, /add-reel, /sign-in, /auth, /recipes/<slug>/remix, /recipes/reel-*, /offline or /goodbye".
  `src/components/analytics/CloudflareAnalytics.test.tsx`: "renders nothing without
  NEXT_PUBLIC_CF_ANALYTICS_TOKEN"; "on a public first page renders the beacon with the token and spa
  false"; "on a private first page renders nothing, even after navigating to a public page".
- [ ] Health. `src/app/api/health/route.test.ts`: "GET and HEAD return 200 with {"status":"ok"} and
  Cache-Control no-store"; "reads no env var and makes no fetch or Supabase call" (spies).
- [ ] Turnstile. `src/lib/turnstile/verify.test.ts`: "turned off (allowed) unless both keys are set";
  "posts secret, response and remoteip to siteverify with a 5 second timeout"; "accepts success with the
  expected action and the site hostname"; "refuses a missing or over-2048-character token, a failed
  check, the wrong action or the wrong hostname"; "a network error or timeout refuses". `src/lib/turnstile/
  client-ip.test.ts`: "prefers x-nf-client-connection-ip, then the first x-forwarded-for".
  `src/components/turnstile/TurnstileField.test.tsx`: "renders nothing without the site key"; "renders
  the widget container with the action and a hidden cf-turnstile-response field"; "loads the Cloudflare
  script once with render=explicit".
- [ ] Bot check wiring. `src/app/sign-in/actions.test.ts`: "sendMagicLink checks Turnstile before
  signInWithOtp"; "a failed check returns the try-again message and sends no email"; "emailRedirectTo is
  siteUrl + /auth/callback with a safeNext next"; "an invalid email is refused"; "not configured says
  not set up yet". `src/app/sign-in/SignInForm.turnstile.test.tsx`: "the email form uses the server
  action and includes the Turnstile field"; "Continue with Google is unchanged".
  `src/app/recipes/[slug]/remix/actions.turnstile.test.ts`: "a failed bot check returns an error and
  removes the uploaded photo before any insert". `src/app/add-reel/actions.turnstile.test.ts`: "a failed
  bot check returns an error before usage or Gemini". `src/components/remix/RemixForm.turnstile.test.tsx`
  and `src/app/add-reel/AddReelForm.turnstile.test.tsx`: "the form includes the Turnstile field".
- [ ] Guards. `src/lib/env.task4.test.ts` (extend): "no NEXT_PUBLIC_ name contains TURNSTILE_SECRET,
  CRON, SENTRY_AUTH, DB_URL or BACKUP"; "turnstile/verify, monitoring/gemini-usage and the sentry server
  config import server-only and no client component imports them"; ".env.example lists every new key
  empty".
- [ ] E2E (no env). `tests/e2e/monitoring.spec.ts`: "/api/health returns ok"; "no analytics, Sentry
  ingest or Turnstile requests without keys"; "sign-in still shows not set up yet".

Files: the migration, `instrumentation.ts`, `instrumentation-client.ts`,
`sentry.{server,edge}.config.ts`, `src/lib/monitoring/{scrub,sentry-options,gemini-usage}.ts`,
`next.config.ts`, `src/lib/analytics/paths.ts`, `src/components/analytics/CloudflareAnalytics.tsx`,
`src/app/layout.tsx`, `src/app/api/health/route.ts`, `src/lib/turnstile/{verify,client-ip}.ts`,
`src/components/turnstile/TurnstileField.tsx`, `src/app/sign-in/{actions.ts,SignInForm.tsx}`,
`src/app/recipes/[slug]/{actions,remix/actions}.ts`, `src/app/add-reel/{actions.ts,AddReelForm.tsx}`,
`src/components/remix/RemixForm.tsx`, `src/app/admin/actions.ts` (`geminiFetch`), `src/app/admin/page.tsx`,
`.env.example`, `README.md` (Sentry, Cloudflare, Turnstile, UptimeRobot and Resend SMTP setup),
`package.json` (`@sentry/nextjs`).

### Slice D addition
- `src/app/admin/actions.sentry.test.ts`: "sendSentryTest checks admin on the server and captures one test message"; file `src/app/admin/actions.ts` (admin-only "Send a test error" button on `/admin`).

## Slice E: Scheduled jobs, token refresh, cleanup, backups and Dependabot
Afterwards:
- GitHub Actions calls `/api/cron/import` once a day. That refreshes the Instagram token before it
  expires and imports new posts as drafts. It then calls `/api/cron/cleanup`, which removes remix photos
  that no remix has used for 24 hours.
- `/admin` shows when each job last ran and when the Instagram token expires.
- A nightly workflow dumps the database, encrypts it with a passphrase, and keeps the encrypted dump as a
  30-day artifact. `docs/backup-restore.md` explains how to restore it.
- Dependabot opens weekly PRs for npm and GitHub Actions.

New migrations:
- `supabase/migrations/20261203000003_instagram_token_and_jobs.sql`:
  - Table `instagram_token (id smallint pk default 1 check (id = 1), access_token text not null check
    (char_length between 1 and 1000), expires_at timestamptz not null, refreshed_at timestamptz not
    null default now(), env_token_sha256 text)`. RLS is on, there are no policies, all privileges are
    revoked from anon and authenticated, and all go to service_role.
  - Table `job_runs (job text pk check in ('import','cleanup','token_refresh'), last_started_at,
    last_ok_at, last_error text check <= 300)`. RLS is on, there is an admin select policy, and writes
    are for service_role only.
  - `instagram_token_status() returns table (expires_at, refreshed_at)`: security definer,
    `search_path = ''`. It raises `42501` unless `is_admin()`. Execute goes to `authenticated`. It never
    returns the token.
- `supabase/migrations/20261203000004_orphan_photos.sql`: `orphan_remix_photos(p_older_than interval
  default '24 hours', p_limit integer default 500) returns setof text`. Security definer,
  `search_path = ''`. It returns `remix-photos` object names older than `p_older_than` that no
  `remixes.photo_path` uses, oldest first, with the limit clamped to 1..1000. Execute is for
  `service_role` only.

Acceptance criteria and tests:
- [ ] Token table. `tests/db/instagram-token.test.ts`: "anon, users and admins cannot select, insert,
  update or delete instagram_token"; "service_role reads and writes the row"; "a second row is refused";
  "instagram_token_status gives the admin expires_at and refreshed_at, never the token"; "users get 42501
  and anon cannot execute it".
- [ ] Job runs. `tests/db/job-runs.test.ts`: "admins read job_runs, users and anon cannot"; "only
  service_role writes".
- [ ] Orphans. `tests/db/orphan-photos.test.ts`: "lists remix-photos objects older than 24 hours that no
  remix uses"; "never lists photos a remix uses, photos newer than 24 hours, or other buckets"; "the
  limit is clamped to 1..1000"; "only service_role can execute it".
- [ ] Cron auth. `src/lib/cron/auth.test.ts`: "accepts Authorization: Bearer <CRON_SECRET>"; "rejects a
  wrong token, a missing header, another scheme, extra spaces or a second token"; "rejects everything
  when CRON_SECRET is unset or shorter than 32 characters"; "compares SHA-256 digests with
  crypto.timingSafeEqual" (spy, called once with two 32-byte buffers for right and wrong tokens of any
  length); "never uses === on the secret" (source check).
- [ ] Token refresh. `src/lib/import/instagram-token.test.ts`: "needsRefresh is true within 10 days of
  expiry and only when the last refresh was over 24 hours ago"; "refreshInstagramToken calls
  graph.instagram.com/refresh_access_token over https and returns the token and expires_at"; "code 190
  throws InstagramTokenError"; "the token never appears in a thrown message".
- [ ] Import job. `src/lib/cron/import-job.test.ts` (injected deps): "uses the stored token and
  refreshes it first when needsRefresh"; "seeds from INSTAGRAM_ACCESS_TOKEN when no row is stored or the
  env token's sha256 changed"; "runs runImport with maxParses 2 and returns imported, skipped, remaining
  and failed counts only"; "a refresh failure still imports with the current token and sends a Sentry
  warning when under 7 days remain"; "records job_runs started, ok, or a scrubbed error of up to 300
  characters". `src/lib/cron/instagram-token-store.test.ts`: "getInstagramAccessToken returns the stored
  token, else the env token, else null"; "exports no raw client".
  `src/app/admin/actions.token.test.ts`: "importNow uses the stored Instagram token when there is one,
  else the env token".
- [ ] Cleanup job. `src/lib/cron/cleanup-job.test.ts`: "removes orphan photos through the Storage API in
  batches of 100"; "only removes names shaped <uuid>/<uuid>.(jpg|png|webp)"; "records job_runs and
  returns the removed count".
- [ ] Routes. `src/app/api/cron/import/route.test.ts` and `src/app/api/cron/cleanup/route.test.ts`:
  "POST with the right bearer runs the job and returns JSON counts with Cache-Control no-store"; "a wrong
  or missing bearer is 401 and runs nothing"; "CRON_SECRET unset is 503 and runs nothing"; "without the
  service key is 503"; "GET is 405"; "the response never contains the token or an error message".
- [ ] Admin status. `src/app/admin/page.jobs.test.tsx`: "shows when the daily import and cleanup last ran
  and the token expiry date"; "warns when the token expires within 7 days or a job's last run failed".
- [ ] Workflows. `tests/ci/workflows.test.ts`:
  - `daily.yml`: "runs on a daily schedule and workflow_dispatch with permissions contents read"; "sends
    CRON_SECRET only in the Authorization header, from secrets via env, to vars.SITE_URL over https";
    "skips with a notice when CRON_SECRET or SITE_URL is not set"; "calls import while remaining > 0, at
    most 3 times, then cleanup, with curl --fail".
  - `backup.yml`: "nightly schedule and workflow_dispatch with permissions contents read"; "installs
    postgresql-client-17 and runs scripts/backup.sh with SUPABASE_DB_URL and BACKUP_PASSPHRASE from
    secrets"; "uploads only *.dump.gpg with retention-days 30 and if-no-files-found error"; "never
    uploads or caches any other path".
  - `dependabot.yml`: "npm and github-actions weekly with grouped minor and patch updates".
- [ ] Backup script. `tests/scripts/backup.test.ts` (runs `bash scripts/backup.sh` with a fake `pg_dump` on
  PATH; skipped with a printed reason only when `gpg` is not installed): "writes only a .dump.gpg file that
  decrypts with the passphrase to the dump"; "the plaintext dump never reaches disk (pg_dump is piped
  into gpg)"; "refuses an empty passphrase or one shorter than 32 characters and writes nothing"; "fails
  without SUPABASE_DB_URL"; "a pg_dump failure fails the script (pipefail) and leaves no file"; "never
  prints the passphrase or the database URL"; "gpg reads the passphrase from a file descriptor, never
  the command line". `vitest.config.mts` includes `tests/scripts/**/*.test.ts`.

Files: the two migrations, `src/lib/cron/{auth,import-job,cleanup-job,instagram-token-store}.ts`,
`src/lib/import/instagram-token.ts`, `src/app/api/cron/{import,cleanup}/route.ts`,
`src/app/admin/{actions.ts,page.tsx}`, `.github/workflows/{daily,backup}.yml`, `.github/dependabot.yml`,
`scripts/backup.sh`, `docs/backup-restore.md`, `vitest.config.mts`, `.env.example` (`CRON_SECRET`),
`README.md` (GitHub secrets, UptimeRobot, restore link). Reuse `runImport`, `fetchInstagramMedia`,
`fetchYouTubeUploads`, `parseCaption`, `geminiFetch`, `existingIds` (moved to a shared helper), the scrubber.

## Security notes
- **Tables:**
  - New: `gemini_calls` (admin read, service-role write), `instagram_token` (service role only, no
    policies; admins see the expiry through a definer function) and `job_runs` (admin read,
    service-role write). RLS is on for all three, which the existing "enables RLS on every public table"
    sweep proves.
  - Read only by their owner through `export_my_data`: `profiles`, `folders`, `saves`, `recipes`
    (outside), `remixes`, `likes`, `remix_reports`, `usage`, `bans`.
  - Deleted for the caller only by `prepare_account_deletion`: outside `recipes` and `remixes`.
  - `storage.objects`: remix photos are removed through the Storage API only, by the owner (own-folder
    policy) or by the service role in the cleanup job.
- **New functions:**
  - Signed-in users: `export_my_data` (invoker), `prepare_account_deletion` (definer, `auth.uid()` only,
    refuses admins) and `instagram_token_status` (definer, admins only).
  - Service role only: `record_gemini_call` and `orphan_remix_photos`.
  - All pin `search_path = ''` and revoke public and anon execute. The anon allow-list test stays at
    `is_admin`, `remix_feed` and `remix_photo_is_public`.
- **Service role:** only the allow-listed modules can import the factory, each exports functions only,
  and every id comes from a verified session or the database, never from the request. Account deletion
  uses it for exactly one call (`auth.admin.deleteUser`).
- **Secrets that stay server-side:** `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `INSTAGRAM_ACCESS_TOKEN`
  (and the stored token), `YOUTUBE_API_KEY`, `TURNSTILE_SECRET_KEY`, `CRON_SECRET`, `SENTRY_DSN`
  (server), `SENTRY_AUTH_TOKEN`. On GitHub only: `SUPABASE_DB_URL` and `BACKUP_PASSPHRASE`.
  Only `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_SENTRY_DSN` and `NEXT_PUBLIC_CF_ANALYTICS_TOKEN`
  are public, and all three are designed to be.
- **Cron:**
  - The bearer token is compared on SHA-256 digests with `timingSafeEqual`.
  - The routes are POST-only and turned off without a 32+ character secret.
  - Responses are `no-store`, hold counts only, and never include error text.
  - The workflow sends the secret in a header from `env`, never in the URL or the command line.
- **Backups:**
  - `pg_dump` is piped straight into `gpg --symmetric --cipher-algo AES256`, and the passphrase is read
    from a file descriptor.
  - Only `*.dump.gpg` is uploaded. A public repo's artifacts can be downloaded by anyone, so a
    plaintext file must never be written to disk or uploaded.
  - The passphrase must be at least 32 characters, and Shefali keeps a copy outside GitHub.
- **Service worker:** it caches anonymous copies of public recipe pages only. It never caches private
  paths, outside recipes, the API, RSC data, cross-origin content except public recipe images, or
  signed URLs. Signing out and deleting the account clear every cache.
- **Sentry:**
  - `sendDefaultPii: false` and no Replay.
  - Emails and tokens are redacted, query strings are stripped, and console and ui breadcrumbs are
    dropped.
  - Outside recipe slugs, which contain a private recipe title, are masked.
  - No user id is attached.
- **Inputs and responses:**
  - The confirmation phrase must match exactly, the Turnstile token is limited to 2048 characters, ids
    are uuids and slugs match `SLUG_RE`.
  - The share routes fetch pictures only from allow-listed hosts, with a 5-second timeout, a 5 MB limit
    and a magic-byte check (no SSRF).
  - The export is sent as an attachment with `nosniff` and `no-store`.
- `/settings`, `/goodbye`, `/offline` and `/remixes/[id]` are `noindex`, and `robots.txt` disallows the
  private areas. Robots rules are only a hint, though. The real protection is still the server-side
  checks and RLS.

## New env vars and where Shefali adds them
| Name | Where | Notes |
|---|---|---|
| `CONTACT_EMAIL` | Netlify (Site configuration > Environment variables) | Shown on /contact and the legal pages; redeploy after changing it |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Netlify, value from Cloudflare dashboard > Turnstile > Add widget | Public, baked in at build: use "Clear cache and deploy site" |
| `TURNSTILE_SECRET_KEY` | Netlify, same Turnstile widget | Server-only |
| `NEXT_PUBLIC_SENTRY_DSN` | Netlify, Sentry > Project settings > Client Keys (DSN) | Public by design, build-time |
| `SENTRY_DSN` | Netlify, same DSN | Server and edge |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Netlify (optional) | Only for readable stack traces (source map upload); off by default |
| `GEMINI_DAILY_BUDGET` | Netlify | Whole number; default 200 |
| `NEXT_PUBLIC_CF_ANALYTICS_TOKEN` | Netlify, Cloudflare dashboard > Web Analytics > Add a site (JS snippet token) | Public by design |
| `CRON_SECRET` | Netlify **and** GitHub (Settings > Secrets and variables > Actions > Secrets), same value | 32+ random characters, e.g. from a password manager |
| `SITE_URL` | GitHub Actions **Variables** (not a secret) | e.g. `https://shefmeetschef.netlify.app` |
| `SUPABASE_DB_URL` | GitHub Actions Secrets, Supabase > Connect > **Session pooler** URI | Includes the DB password |
| `BACKUP_PASSPHRASE` | GitHub Actions Secrets, plus a copy in her password manager | 32+ characters; without it backups cannot be read |
| `SUPABASE_SERVICE_ROLE_KEY` | Netlify (already exists) | Now also used for account deletion, the Gemini counter and jobs |

Every key goes in `.env.example` with an empty value, apart from the GitHub-only ones, which the README
lists instead.

## What cannot be tested locally, and how each is checked instead
- **GitHub Actions schedules.**
  - Locally: `tests/ci/workflows.test.ts` checks the YAML (schedule, permissions, secret handling, loop),
    and the route and job tests cover the server side. A developer can also run the cron routes against
    `npm run dev` with `curl` and a local `CRON_SECRET`.
  - On GitHub: after merging, Shefali runs both workflows once with "Run workflow"
    (`workflow_dispatch`). `/admin` then shows the new `job_runs` times, and the backup run shows a
    `.dump.gpg` artifact.
  - The reviewer checks that schedules only run on the default branch.
- **Backups and restore.** `tests/scripts/backup.test.ts` runs the real script with a fake `pg_dump`
  and real `gpg`. Once after launch, Shefali (with Claude) downloads one artifact, decrypts it, and
  restores it into a free scratch Supabase project, following `docs/backup-restore.md`. A row count
  check against production is written down in the doc.
- **Sentry.** The scrubbers and the init options are unit-tested, and the e2e test proves nothing is
  sent without a DSN. On a deploy preview with the DSNs set, Shefali triggers a browser error and a
  server error (an admin-only "Send a test error" button on `/admin`, added in D). She then checks in
  Sentry that the events arrived with no email, cookies, query strings or `access_token`.
- **Lighthouse CI on GitHub.** `tests/ci/lighthouse.test.ts` checks the thresholds and URLs, and
  `npx lhci autorun` can be run by hand if Chrome is installed. The proof is the first PR run, whose
  report is uploaded as an artifact. After launch, Shefali runs PageSpeed Insights on the live home and
  recipe pages, because production also loads Sentry, Turnstile and analytics.
- **Turnstile.**
  - The siteverify logic is unit-tested with a mocked `fetch`, and the wiring tests prove each action
    refuses before doing any work.
  - On a deploy preview, Cloudflare's documented test keys are used first: the always-pass key lets the
    email link, a remix and an add-reel through, and the always-fail key blocks all three with the
    friendly message. Then the real keys go in.
  - The e2e tests cannot cover this, because the forms need Supabase.
- **Cloudflare Web Analytics and UptimeRobot.** Unit tests cover which paths load the beacon, and the
  e2e test proves there is no beacon without a token. After launch, the Cloudflare dashboard should
  show visits to public pages only. The UptimeRobot monitor on `/api/health` should show "up", and
  pausing the site (or pointing the monitor at a bad path) confirms the email alert arrives.
- **Real Supabase deletion and storage.** PGlite has no Auth or Storage API, so the tests prove the SQL
  (`prepare_account_deletion`, the FK sweep, storage RLS) and the order of calls with injected deps.
  On the real project, test it once by hand: create a throwaway account, add a save, a folder, a reel,
  a remix with a photo, a like and a report, then delete it. The SQL editor should show no rows for that
  id, the `remix-photos/<id>/` folder should be empty, and the user should be gone from Authentication.
- **Instagram token refresh.** Unit-tested with mocked Graph responses. After the first daily run,
  `/admin` shows a new expiry about 60 days out.

## Risks
- **The service role is now used in four places.** Each one is a narrow function behind a factory, and
  the guard test limits who can import it. It still bypasses RLS, so the reviewer checks every new call
  site.
- **Account deletion is not one transaction across the database, Storage and Auth.** If the run stops
  part-way, the account stays and some content is gone. Running it again finishes the job, and the
  cleanup job removes any leftover photos. A JWT that was already issued stays valid until it expires
  (at most 1 hour), but every write then fails on the foreign keys.
- **Ban evasion.** A banned user can delete their account and sign up again with the same email
  (see open question 5).
- **Deleted data stays in backups for up to 30 days.** The privacy policy says so.
- **Photos are not in the backup.** `pg_dump` saves only storage metadata. Losing the Supabase project
  would lose the photos (R2 later).
- **Restore details.** `pg_dump` must be the same major version as the server, or newer (client 17).
  Restoring `auth` data into a new project needs care, so the restore doc runs the migrations first,
  then restores data only.
- **GitHub turns off scheduled workflows in public repos after 60 days with no commits.** Dependabot PRs
  do not count until they are merged. `/admin` shows a warning when the last import is older than 3
  days.
- **Netlify function time limit (about 10 s).** The import is split into 2-parse calls. If Instagram or
  Gemini is slow, a call can still time out. The next call, or the next day, carries on.
- **The service worker can serve stale pages.** A bug in `sw.js` could keep serving old pages. Versioned
  caches, `Cache-Control: no-cache` on `sw.js`, and a documented kill switch (deploy an `sw.js` that
  unregisters itself) cover this. Offline client-side navigation depends on Next falling back to a full
  page load when the RSC fetch fails, which the e2e test checks.
- **`Clear-Site-Data` is not supported everywhere** (Safari supports part of it). The page also clears
  the caches itself.
- **Sentry adds JavaScript** to every page, which may cost a few Lighthouse performance points
  (performance is not gated). Tracing is off to stay inside the free quota.
- **Turnstile fails closed.** If Cloudflare is down, email sign-in, remix posting and add-reel are
  refused. Google sign-in still works.
- **Story images:** WebP remix photos are drawn without the photo. The fonts must be bundled for
  Netlify, and the e2e test checks the PNG. A hidden remix's card can stay in the CDN cache for up to 5
  minutes.
- **Gemini counting.** A call is counted when it is sent, even if it then fails. If the counter cannot
  be written, the alert does not fire, and there is no other alert for that. Google can change the
  free-tier limits, so the budget should be checked every so often.
- **The orphan cleanup could race a remix being posted** with a photo uploaded more than 24 hours
  earlier. The service role skips the in-use rule, so that photo could be removed. This is very unlikely
  with the normal form, and it is noted for the reviewer.
- **Cloudflare beacon.** With `spa: false`, client-side navigation between public pages is not counted
  either, so page views are under-counted. That is the price of never reporting private pages.

## Open questions for Shefali (each with the default we build)
1. **Contact email:** which address should `/contact` and the legal pages show? Default: until
   `CONTACT_EMAIL` is set, the pages say "message @shefmeetschef on Instagram". We suggest a separate
   address (for example a free Cloudflare Email Routing alias) rather than your personal email.
2. **Gemini daily budget:** how many Gemini calls a day should count as 100%? Default: 200 a NZ day,
   so the warning fires at 160. Please check the current free limit for `gemini-2.5-flash` in Google AI
   Studio, because Google changes it. Nothing is blocked; it is only a warning.
3. **Gemini free tier data use:** Google may use free-tier prompts and photos (questions, reel captions,
   remix photos) to improve its products. Default: stay on the free tier and say this plainly in the
   privacy policy.
4. **Admin accounts:** can an admin delete their own account from `/settings`? Default: no. The page
   explains why and points to `/contact`.
5. **Ban evasion:** should a banned user who deletes their account be blocked from signing up again with
   the same email? Default: no, it is accepted for now (that would mean keeping a hash of their email).
6. **Draft legal pages:** should the "Draft, not yet reviewed" note show on the live site until you've
   read them? Default: yes. You switch it off by setting `LEGAL_REVIEWED`.
7. **Providers and regions:** please confirm Supabase is in Sydney (ap-southeast-2). Netlify functions
   run in the US by default, and the privacy policy will say so. Default: as written.
8. **Takedowns:** how quickly will you answer a takedown or privacy request? Default: "within 5 working
   days"; content is hidden at once on request.
9. **Data export photos:** should the export include links to your photos (valid for 1 hour)? Default:
   yes.
10. **Share cards:** the remix story shows the cook's first name and the recipe title, but not what they
    changed. Is that right? Default: yes.
11. **Single remix page:** sharing needs a page for one remix (`/remixes/<id>`). Should it exist, kept
    out of search engines and the sitemap? Default: yes. Should the `/remixes` gallery be in the sitemap?
    Default: no.
12. **App icon:** do you have artwork for the home-screen icon (512x512)? Default: a generated "S" and
    heart monogram in cocoa and cream until you send one.
13. **Offline:** how many recipes should be kept offline? Default: the last 40 opened, plus up to 30
    saved Shef recipes.
14. **Job times:** the daily import and cleanup run at about 3am NZ time and the backup at about 2am.
    Default: as stated.
15. **Turnstile:** if Cloudflare's check is down, should we refuse (safer) or let people through?
    Default: refuse, with a "please try again in a minute" message. Google sign-in still works.
16. **Backups:** are 30 days of encrypted database backups enough, knowing photos are not included?
    Default: yes for launch; photo backups come with the move to R2.

## As built

All five slices went through tester, implementer and reviewer; every blocking finding was sent back
as a failing test and fixed. Differences from the plan above:

- **Migrations:** `20261203000001_account_data`, `000003_instagram_token_and_jobs`,
  `000004_orphan_photos`, `000005_export_remix_ids` (export includes each remix id),
  `000006_gemini_calls`, `000007_gemini_calls_row` (`record_gemini_call` returns
  `(alert, day, calls)`), `000008_remix_photo_age` (a remix photo must be under 12 hours old;
  orphan cleanup never looks at anything newer than 24 hours). `000002` is unused.
- **Slice A:** below `sm` the header's Settings link is a 44px gear icon. Privacy and terms say
  Shef (as admin) can see outside reels, remixes and photos. Sign-out uses `scope: "local"` and
  always reaches `/goodbye`. A partial account deletion says so. `UUID_RE` lives in `src/lib/uuid.ts`.
- **Slice B:** remix story headings are at most 80 characters. ShareButton preloads the story file
  (on mount, or on pointer/focus in lists) so `navigator.share` runs straight from the tap (iOS).
  Story routes 308 any query string to the bare path; swr is 3600 (recipes) and 60 (remixes).
  Fonts are bundled with `outputFileTracingIncludes`. The cover image gets `crossOrigin` only for
  public Supabase recipe-images URLs. Imported recipes with Instagram/YouTube covers get a card
  without a photo (open question: copy covers into `recipe-images` on import).
- **Slice C:** the shell re-precaches itself after a clear; cache writes never break a network
  response; only CORS 200 recipe images are cached; already-cached saved recipes are not
  re-fetched. Cached anonymous recipe HTML can contain hour-long signed remix photo URLs (the
  same ones any visitor gets). `short_name` is "ShefChef". Bump `VERSION` in `sw.js` on changes.
- **Slice D:** `@sentry/nextjs` is pinned to v10 (v11 moved `withSentryConfig`). The browser SDK
  loads only when `NEXT_PUBLIC_SENTRY_DSN` is set (shared JS 105 kB). No tracing. The scrubber also
  cleans `contexts` and `extra`. Turnstile keeps its token in state (a re-render used to wipe it),
  and the hostname check is strict (see README for deploy previews). Email sign-in now goes
  through a server action. No `global-error.tsx` yet (follow-up).
- **Slice E:** cron routes share `src/lib/cron/route.ts`. The daily workflow still runs cleanup when
  the import fails, then fails. Backups dump only `public`, `auth` and `storage`; actions are pinned
  to SHAs. The restore loads data in one transaction with `ON_ERROR_STOP`. `/admin` shows job
  status, "did not finish" and token refresh failures.
