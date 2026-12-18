# Import now times out (504)

Netlify ended `POST /admin` (Import now) after 30 s with 504 Gateway Timeout. One run parsed up to
3 captions in a row, each with a 20 s Gemini timeout.

## Slice: a time budget per run

- `runImport` starts no new Gemini parse once `IMPORT_TIME_BUDGET_MS` (10 s) has passed since
  the run began. Unparsed posts count as `remaining`, and the next run picks them up.
- The caption parse timeout drops from 20 s to `GEMINI_PARSE_TIMEOUT_MS` (12 s), so the budget
  plus one call stays under 25 s.
- `now` and `timeBudgetMs` can be injected for tests.

Tests: `src/lib/import/run-import.time-budget.test.ts`.
