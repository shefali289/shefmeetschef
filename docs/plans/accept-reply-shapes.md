# Recipe posts marked "no recipe", and slow single posts

Live result: posts whose captions clearly hold recipes came back as "no recipe", and one post hit
the 12 s Gemini timeout.

## Slice A: accept the shapes Gemini actually sends

- Ingredients given as plain lines ("200 g paneer") are kept whole as the item.
- Other field names are accepted: item, name or ingredient; qty, quantity or amount; unit or
  units. For steps: text, instruction, step or description.
- The step list may be called steps, instructions or method. A single string counts as one step.
- A reply nested under `recipe`, or sent as a one-item list, is unwrapped.
- Content wins over `has_recipe: false`: with ingredients or steps it is a draft, and with
  neither it is "no recipe".

## Slice B: faster thinking and more time per post

- Each model has a ladder of thinking settings, fastest first. On a 400 it moves one rung down:
  Gemini 3 Flash and the `-latest` aliases go minimal, then low, then none; Pro models go low,
  then none; 2.5 models go budget 0, then none.
- A run gets 6 s to start parses (was 10 s), and one parse may take up to 18 s (was 12 s), so the
  worst case is still about 24 s, under the 30 s limit.

Tests: `gemini-lenient.test.ts`, `gemini-request.test.ts`, `gemini-fallback.test.ts` and
`run-import.time-budget.test.ts`.
