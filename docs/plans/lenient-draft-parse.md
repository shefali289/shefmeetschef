# Lenient draft parsing

The first live replies from Gemini failed "Gemini output did not match the recipe schema". The
check was stricter than real replies: reels often list ingredients but say "method in the video"
(no steps), and amounts come back as 0, "to taste" or numbers in strings.

## Slice: keep every usable draft

- Only a missing title, or a reply that isn't a JSON object, fails. The error now names the
  problem, for example "(title)".
- Blank or malformed ingredients and steps are dropped. Steps may be plain strings.
- A recipe may have no steps, or no ingredient list. With neither, it counts as "no recipe".
- A qty of 0, a negative qty or a word is stored as no amount. A word like "to taste" becomes the
  note when there is no note.
- Servings and minutes accept numbers sent as strings. Anything else is ignored (default 4
  servings, no minutes).
- Tags accept a single string or null.
- Drafts are reviewed before publishing, and the DB already allows empty arrays.

Tests: `src/lib/import/gemini-lenient.test.ts`. One older test changes to the new spec.
