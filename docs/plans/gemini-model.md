# Gemini model 404

Live imports failed with "Gemini request failed with status 404": the pinned `gemini-2.5-flash`
model is no longer served for this key.

## Slice: configurable model with a stable default

- Default model becomes the `gemini-flash-latest` alias, which Google keeps on a live Flash model.
- `GEMINI_MODEL` (server-only, optional) overrides it. It is trimmed, and ignored unless it is a
  plain model name (`^[a-z0-9][a-z0-9.-]{0,63}$`), so it can't change the request path.
- The caption parser, Ask Shef and the remix check all use `geminiModel()`.
- Existing tests that pinned the old default URL now expect `gemini-flash-latest`. This is a
  spec change, not a weakened test.

Tests: `src/lib/import/gemini-model.test.ts`.
