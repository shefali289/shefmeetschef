# Instagram system-user token (Meta "Unified login")

Meta's Instagram API setup now issues a Facebook Login for Business system-user token (starts
`EAA`, never expires) instead of an Instagram Login token (starts `IG`, 60 days, refreshable).
The import must accept both.

## Slice A: fetch media with a system-user token

`fetchInstagramMedia({ accessToken, igUserId, fetch, limit })`

- `IG...` tokens: unchanged (`graph.instagram.com/me/media`).
- `EAA...` tokens: `https://graph.facebook.com/v23.0/<igUserId>/media` with the same fields.
  Paging links are only followed to `graph.facebook.com` over https.
- `EAA...` token without a numeric `igUserId`: throws `InstagramError` naming
  `INSTAGRAM_USER_ID` (never the token). A non-numeric id is rejected the same way, so it can
  never change the request path.
- `isSystemUserToken(token)`: true for `EAA` tokens.

Tests: `src/lib/import/instagram.system-user.test.ts`.

## Slice B: no refresh for system-user tokens

- `runImportJob`: when the env token is a system-user token, import with it directly. No
  read, save or refresh of the stored token, and no `token_refresh` runs.
- `getInstagramAccessToken()`: returns the env token when it is a system-user token.
- Both the daily job and "Import now" pass `INSTAGRAM_USER_ID` through.

Tests: `src/lib/cron/import-job.system-user.test.ts`,
`src/lib/cron/instagram-token-store.system-user.test.ts`.

## Config

`.env.example` gains `INSTAGRAM_USER_ID=` (the numeric Instagram account id shown on the Meta
app's "Generate access tokens" list; not a secret, server-only).
