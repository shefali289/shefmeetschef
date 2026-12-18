# Gemini: answer whatever model and settings Google accepts

Live imports hit three different Gemini errors: 404 (`gemini-2.5-flash` retired), a timeout
(`gemini-flash-latest` thinks for too long) and 400 (`gemini-flash-lite-latest` rejecting
`thinkingBudget: 0`). Without a key in the dev workspace, each fix could only be checked live.

## Slice: one Gemini client with fallbacks

- `geminiGenerate()` in `gemini-parser.ts` is now the only place that calls generateContent.
  The caption parser, Ask Shef and the remix check all use it.
- Models are tried in this order: the last model that worked, `GEMINI_MODEL`, then
  `gemini-flash-lite-latest`, `gemini-2.5-flash-lite`, and `gemini-flash-latest` last. The last
  one is slow, so it is never remembered as the working model.
- Thinking is kept as low as each family allows: `thinkingBudget: 0` on 2.5, and
  `thinkingLevel: "low"` on Gemini 3 and the `-latest` aliases. On a 400 the same model is tried
  once more without it. Both settings are never sent together.
- All attempts share one timeout, so a parse never takes longer than 12 s and the import run
  stays inside Netlify's 30 s limit.
- A 400 or 404 moves on to the next model. A bad key or an unsupported region
  (API_KEY_INVALID, FAILED_PRECONDITION, PERMISSION_DENIED) is thrown at once. So are a 429
  (to save the daily quota, even though limits are per model), a 5xx and a timeout. A timeout also
  clears the remembered model.
- Errors carry Google's own message, shortened, with anything that looks like an API key removed.

Tests: `src/lib/import/gemini-fallback.test.ts`, `src/lib/import/gemini-request.test.ts`.
