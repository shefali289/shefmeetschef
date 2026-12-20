# Import all: move past a post that keeps timing out

Live run: Import all stopped with "the same posts keep failing", 36 posts still waiting. One post
(a timeout) sat first in the queue. Timeouts are not recorded as skips (so they can be retried),
and one 18 s timeout uses the whole 6 s batch budget, so every batch hit the same post.

## Slice: try failed posts last

- `runImport` takes `tryLast` (keys like `instagram:<id>`) and parses those posts after all others.
- `importBatch(tryLast)` validates the keys on the server (`parseImportKeys`: a list of at most
  200 `instagram|youtube:<id>` strings, everything else dropped) and returns `failedKeys`.
- `ImportAllButton` collects failed keys across batches and sends them with each call. When only
  failing posts are left, the existing 3-stalled-batches rule stops the run.
- The daily cron is unchanged: one run a day retries naturally.

Tests: `src/lib/import/run-import.try-last.test.ts`, `src/app/admin/ImportAllButton.test.tsx`.
