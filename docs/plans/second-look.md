# Import: a second look when the AI misses a recipe

Shef's public posts (read in her browser) show the layout the importer kept rejecting:
a title line, a short blurb, `Ingredients:` with `* item` lines and no amounts, `Recipe:` with
`* step` lines, then hashtags. Paneer Chips, Ragi & Sooji Sandwich, Pesto Pasta Salad and the
Rajasthani Onion & Tomato Sabzi all have this layout and were not imported, while other posts with
the same layout were. So the fast Lite model is inconsistent, not the prompt alone.

## Slice: second look

- `captionLooksLikeRecipe(caption)`: true for an ingredients heading with two or more list lines, or a
  method heading (recipe, method, steps, instructions, directions) with three or more list lines.
  False for promos and "café vibes" posts. Fixtures: `src/lib/import/fixtures/shef-captions.ts`
  (Shef's own captions).
- `parseCaption`: when the first answer is "no recipe" but the caption looks like a recipe, ask
  `gemini-flash-latest` again with a note that the caption does contain a recipe. Both looks share
  the 18 s parse limit; with under 4 s left, no second call.
- If the second look also says no, throw a `DraftValidationError`: the post is recorded as failed
  and listed on /admin, so one stubborn post never blocks the queue. With under 4 s left, throw a
  `GeminiError` instead (retried next run). Gemini errors are
  not recorded as skips.
- Prompt: ingredient lists without amounts are a recipe (qty and unit null); steps often sit under
  a "Recipe:" or "Method:" heading.

Tests: `src/lib/import/missed-recipe.test.ts`.

## Follow-up: keep the second look fast

Live, posts timed out ("The operation was aborted due to timeout") after the second look moved to
`gemini-flash-latest`, the slow model that timed out before. The second look now uses the same
fast models as the first, with the note that the caption holds a recipe.
