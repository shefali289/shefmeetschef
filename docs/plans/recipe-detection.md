# Import: find recipes the AI was skipping, and survive a busy model

Import all turned about 8 of Shef's ~50 posts into drafts. Most of the rest were marked
"no recipe", although Shef says many captions do have recipes. The system prompt said a recipe
needs "ingredients and method", so a caption that lists ingredients and says "full recipe in the
video" (common on Reels) was rejected. A 503 "model is overloaded" also stopped runs.

## Slice 1: a caption with ingredients is a recipe

- The system prompt says a caption is a recipe when it lists ingredients OR describes how to make
  the dish; it does not need both. Missing steps come back as an empty list.
- It names the shapes Shef's captions use: emoji bullets, dashes, line breaks, Hindi or Hinglish
  words, hashtags, "recipe in video / comments" notes. These are not reasons to say no.
- `has_recipe` false only when the caption has no ingredients and no method (a promo, a
  greeting, a giveaway, a collab notice).
- When no title is written, the model names the dish.
- `toDraft` already keeps a draft with ingredients and no steps (tested).

Tests: `src/lib/import/recipe-detection.test.ts` checks the prompt text and that an
ingredients-only reply becomes a draft.

## Slice 2: a busy model falls back

- 500, 502, 503 and 504 move on to the next model, like 400 and 404. A 429 is still thrown at
  once (saves the daily quota); fatal key errors and timeouts too.

Tests: `src/lib/import/gemini-fallback.test.ts`.

## After merge

Run once in the Supabase SQL Editor, then click Import all on /admin:

    delete from public.import_skips where reason = 'no_recipe';
