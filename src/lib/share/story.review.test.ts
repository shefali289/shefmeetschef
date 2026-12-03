// @vitest-environment node
import { describe, expect, it } from "vitest";
import { STORY_TITLE_MAX, remixStoryText } from "./story";

/*
 * Task 4 review (blocking 1): remixStoryText's whole heading "<first name>'s remix of <title>" is at
 * most STORY_TITLE_MAX (80) characters. The name is never cut (it is at most 40 characters, from
 * remix_feed); the recipe title part is cut and ends in "…". Short headings are unchanged.
 */

const len = (s: string) => Array.from(s).length;

describe("remixStoryText heading length (review)", () => {
  it("the whole heading is at most 80 characters with a 40-character name and an 80-character title", () => {
    const name = "Bartholomewmaximilianalexanderjonathanxy"; // 40 characters, one word
    expect(name).toHaveLength(40);
    const title = "Slow Cooked Kashmiri Lamb Rogan Josh With Saffron Rice And Mint Raita For Sunday"; // 80
    expect(title).toHaveLength(80);

    const { heading } = remixStoryText({ authorName: name, recipeTitle: title });
    expect(len(heading)).toBeLessThanOrEqual(STORY_TITLE_MAX);
    const prefix = `${name}'s remix of `;
    expect(heading.startsWith(prefix)).toBe(true);
    expect(heading.endsWith("…")).toBe(true);
    // the title part is a cut-down start of the real title
    const titlePart = heading.slice(prefix.length, -1).trimEnd();
    expect(titlePart.length).toBeGreaterThan(0);
    expect(title.startsWith(titlePart)).toBe(true);
  });

  it("an 80-character title with a short name is still cut to fit", () => {
    const title = "x".repeat(80);
    const { heading } = remixStoryText({ authorName: "Priya", recipeTitle: title });
    expect(len(heading)).toBeLessThanOrEqual(STORY_TITLE_MAX);
    expect(heading.startsWith("Priya's remix of x")).toBe(true);
    expect(heading.endsWith("…")).toBe(true);
  });

  it("a heading that already fits is unchanged", () => {
    expect(remixStoryText({ authorName: "Priya", recipeTitle: "Masala Chai" }).heading).toBe("Priya's remix of Masala Chai");
    // exactly 80 characters: no ellipsis
    const name = "Sam";
    const title = "t".repeat(80 - len("Sam's remix of "));
    expect(remixStoryText({ authorName: name, recipeTitle: title }).heading).toBe(`Sam's remix of ${title}`);
  });
});
