# Task 4 brief: launch ready

Source: Shefali's plan doc ("ShefMeetsChef app plan"), "Running it safely" table. Tasks 1 to 3 are
merged. Read `CLAUDE.md`, `docs/plans/task-{1,2,3}.md` (including "As built") and the code first.
Migrations are append-only. Every new outside service is optional: with no key the site still
builds and runs, and the feature is simply off.

## 1. Legal and privacy (NZ Privacy Act 2020, GDPR)
- Pages: `/privacy`, `/terms` (terms of use plus community rules), `/disclaimer` (allergy and health),
  `/contact` (takedown and privacy contact, using a contact email from an env var, never hard-coded),
  `/data-deletion` (what Meta's Platform Terms need for the Instagram app). Plain, warm, short.
- Privacy policy names what is stored, where (Supabase in Sydney, Gemini in the US, Netlify) and
  why; cookieless analytics so no cookie banner; minimum age 16.
- Terms: users agree Shef may feature their remix in a reel with credit; outside reels store only
  recipe facts and the link, never the video; how takedowns work.
- Footer links to all of them. Sign-in page says "By signing in you agree to the Terms and Privacy
  policy, and confirm you are 16 or over."
- `/settings` (signed in): download my data (JSON of profile, saves, folders, outside recipes,
  remixes, likes, reports, usage) and delete my account (removes their rows and their storage
  photos, then the auth user). Deletion is server-side and confirmed inline.
- Mark these as drafts for Shefali to read; they are not legal advice.

## 2. SEO and accessibility
- `sitemap.xml` (home, recipes list, live Shef recipes, challenges, legal pages; never outside
  recipes, remixes pages per user, admin or settings) and `robots.txt` (disallow admin, settings,
  add-reel, cookbook).
- Lighthouse CI in GitHub Actions on the built site (accessibility >= 95, SEO >= 95, best practices
  >= 90 on home, a recipe page and /recipes), plus an axe check in Playwright on key pages.

## 3. Share cards
- "Share" on recipe and approved remix pages: a story-sized image (1080x1920) with the photo, title,
  the wordmark and @shefmeetschef, made on the server (`next/og`), plus the Web Share API with a
  copy-link fallback. Remix cards use only public data.

## 4. PWA
- Web app manifest (name, icons from the brand, theme colours), installable.
- Service worker: offline shell plus the recipe pages the user has opened or saved, so recipes work
  in the kitchen without signal. Never cache admin, settings, API or signed photo URLs.

## 5. Monitoring and analytics
- Sentry for server and browser errors when `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` are set; no
  personal data sent (no emails, no recipe text in breadcrumbs).
- Gemini usage alert: count Gemini calls per day in the database; when a day passes 80% of the
  configured daily budget, log a Sentry warning once.
- Cookieless analytics (Cloudflare Web Analytics token from env) on public pages only.
- Uptime: document UptimeRobot setup and add a `/api/health` route (no secrets, no DB writes).

## 6. Scheduled jobs and backups (GitHub Actions)
- Daily import: a protected route (`CRON_SECRET` bearer) that runs the task 1 import and refreshes
  the Instagram long-lived token before it expires (store the token and its expiry in an
  admin-only table, encrypted is not required but never readable by users). A GitHub Actions
  schedule calls it once a day.
- Nightly backup: GitHub Actions runs `pg_dump` with `SUPABASE_DB_URL`, encrypts it with a
  passphrase secret, and keeps it as a workflow artifact for 30 days. Document the restore steps.
- Cleanup job: remove remix photos that no remix uses after 24 hours.
- Dependabot for npm and GitHub Actions.

## 7. Bot check
- Cloudflare Turnstile on sign-in (email link), remix posting and add-reel when keys are set;
  verified on the server.

## Out of scope
Payments (Stripe), the mobile app, custom email provider setup (document Resend SMTP in the README
only).

## Constraints
CLAUDE.md rules. Free tiers. No secrets in repo; every new key goes in `.env.example` empty and the
README says where Shefali adds it. Strict TDD with the four agents. Keep the look.
