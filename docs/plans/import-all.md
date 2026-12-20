# Import all button

Shef asked for one button that imports every waiting post. One batch has to stay inside
Netlify's 30 s limit, so the button runs batch after batch from the browser.

## Slice A: `importBatch` server action

- Admins only, checked before any DB call (same as `importNow`).
- Runs one import (shared `runAdminImport`), saves the last-import cookie, revalidates /admin.
- Returns counts only: `{ imported, noRecipe, failed, remaining, error? }`.

## Slice B: `ImportAllButton` (client)

- Calls `importBatch` repeatedly until `remaining` is 0.
- Stops on an error, on Stop (after the current batch), after 3 batches in a row with no progress
  (the same posts keep timing out), after 80 batches, or when the call itself throws.
- A `role="status"` polite line shows running totals and how many are still waiting. Both
  buttons are 44px tap targets.
- The drafts list updates on its own, because each batch revalidates /admin.

Tests: `ImportAllButton.test.tsx`, `actions.test.ts` (auth) and `page.challenge.test.tsx`
(button shown).
