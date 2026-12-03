// @vitest-environment node
import { describe, expect, it } from "vitest";
import { STORY_SIZE, STORY_TITLE_MAX, allowedImageUrl, recipeStoryText, remixStoryText, storyTitle } from "./story";

/*
 * Contract (task 4 slice B): src/lib/share/story.ts, pure helpers for the 1080x1920 story cards.
 * - STORY_SIZE = { width: 1080, height: 1920 }.
 * - allowedImageUrl(url, { supabaseUrl, siteUrl }): true only for an https URL whose origin is the
 *   Supabase project origin or the site origin. Anything else (http, other hosts, look-alike
 *   hosts, other ports, credentials, data:, javascript:, relative, non-strings) is false. No SSRF.
 * - recipeStoryText({ title }) -> { heading: title, wordmark: "shefmeetschef", handle: "@shefmeetschef" }.
 * - remixStoryText({ authorName, recipeTitle }) -> heading "<first name>'s remix of <title>";
 *   never the changes text. No name (or one that looks like an email) -> "A home cook".
 * - storyTitle cuts titles longer than 80 characters to 80, ending in "…".
 */

const ORIGINS = { supabaseUrl: "https://abc.supabase.co", siteUrl: "https://shef.example" };

describe("story helpers", () => {
  it("allowedImageUrl accepts only https on the Supabase project host or the site origin", () => {
    const ok = [
      "https://abc.supabase.co/storage/v1/object/public/recipe-images/masala-chai.jpg",
      "https://abc.supabase.co/storage/v1/object/sign/remix-photos/u/p.jpg?token=abc",
      "https://shef.example/og-default.png",
      "https://ABC.supabase.co/storage/v1/object/public/recipe-images/x.png",
    ];
    for (const url of ok) expect({ url, ok: allowedImageUrl(url, ORIGINS) }).toEqual({ url, ok: true });

    const refused: unknown[] = [
      "http://abc.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "http://shef.example/og-default.png",
      "https://xyz.supabase.co/storage/v1/object/public/recipe-images/x.jpg",
      "https://abc.supabase.co.evil.example/x.jpg",
      "https://evil.example/abc.supabase.co/x.jpg",
      "https://evil.example/?u=https://abc.supabase.co/x.jpg",
      "https://abc.supabase.co@evil.example/x.jpg",
      "https://user:pass@abc.supabase.co/x.jpg",
      "https://abc.supabase.co:8443/x.jpg",
      "https://shef.example.evil.example/x.jpg",
      "https://instagram.fakl1-1.fna.fbcdn.net/v/t51/cover.jpg",
      "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/x.jpg",
      "https://127.0.0.1/x.jpg",
      "file:///etc/passwd",
      "data:image/png;base64,iVBORw0KGgo=",
      "javascript:alert(1)",
      "//abc.supabase.co/x.jpg",
      "/og-default.png",
      "not a url",
      "",
      null,
      undefined,
      42,
      { href: "https://abc.supabase.co/x.jpg" },
    ];
    for (const url of refused) {
      expect({ url, ok: allowedImageUrl(url, ORIGINS) }).toEqual({ url, ok: false });
    }

    // Without Supabase only the site origin is allowed, and an http site origin (local dev) allows nothing.
    expect(allowedImageUrl("https://abc.supabase.co/x.jpg", { supabaseUrl: null, siteUrl: "https://shef.example" })).toBe(false);
    expect(allowedImageUrl("https://shef.example/og-default.png", { supabaseUrl: null, siteUrl: "https://shef.example" })).toBe(true);
    expect(allowedImageUrl("http://localhost:3000/og-default.png", { supabaseUrl: null, siteUrl: "http://localhost:3000" })).toBe(false);
  });

  it("recipe story text is the title, the wordmark and @shefmeetschef", () => {
    expect(recipeStoryText({ title: "Masala Chai" })).toEqual({
      heading: "Masala Chai",
      wordmark: "shefmeetschef",
      handle: "@shefmeetschef",
    });
  });

  it("remix story says <first name>'s remix of <title> and never the changes text", () => {
    const remix = {
      authorName: "Priya Sharma",
      recipeTitle: "Masala Chai",
      changes: "Swapped dairy for oat milk, call me on 021 555 0101",
      photoUrl: "https://abc.supabase.co/storage/v1/object/sign/remix-photos/u/p.jpg?token=t",
    };
    const text = remixStoryText(remix);
    expect(text.heading).toBe("Priya's remix of Masala Chai");
    expect(text.wordmark).toBe("shefmeetschef");
    expect(text.handle).toBe("@shefmeetschef");
    const all = JSON.stringify(text);
    expect(all).not.toContain("oat milk");
    expect(all).not.toContain("021 555");
    expect(all).not.toContain("Sharma");
    expect(all).not.toContain("token=");

    // no name, a blank name or an email-looking name: never shown
    for (const authorName of [null, "", "   ", "priya@example.com"]) {
      const t = remixStoryText({ authorName, recipeTitle: "Masala Chai" });
      expect(t.heading).toBe("A home cook's remix of Masala Chai");
    }
  });

  it("titles are cut at 80 characters with an ellipsis", () => {
    expect(STORY_TITLE_MAX).toBe(80);
    const exact = "a".repeat(80);
    expect(storyTitle(exact)).toBe(exact);
    expect(storyTitle("Masala Chai")).toBe("Masala Chai");

    const long = `Grandma's ${"very ".repeat(30)}slow-cooked lamb rogan josh`;
    const cut = storyTitle(long);
    expect(cut.length).toBeLessThanOrEqual(80);
    expect(cut.endsWith("…")).toBe(true);
    expect(long.startsWith(cut.slice(0, -1).trimEnd())).toBe(true);
    expect(recipeStoryText({ title: long }).heading).toBe(cut);
    // CHANGED IN TASK 4 REVIEW: the whole remix heading (not just the recipe title) is at most 80
    // characters, so the recipe title part is cut shorter. See story.review.test.ts.
    const remixHeading = remixStoryText({ authorName: "Sam", recipeTitle: long }).heading;
    expect(remixHeading.startsWith("Sam's remix of ")).toBe(true);
    expect(Array.from(remixHeading).length).toBeLessThanOrEqual(80);
    expect(remixHeading.endsWith("…")).toBe(true);
  });

  it("STORY_SIZE is 1080x1920", () => {
    expect(STORY_SIZE).toEqual({ width: 1080, height: 1920 });
  });
});
