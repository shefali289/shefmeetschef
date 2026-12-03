// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "./manifest";

/*
 * Contract: src/app/manifest.ts default-exports manifest(): MetadataRoute.Manifest (Next serves it at
 * /manifest.webmanifest). Name "ShefMeetsChef", a short name of at most 12 characters, start_url "/",
 * scope "/", display "standalone", theme_color = --color-cocoa and background_color = --color-cream
 * from src/app/globals.css. Icons come from /icons/<size>: 192 and 512 (purpose any) and a maskable
 * 512.
 */

function token(name: string): string {
  const css = readFileSync(resolve(__dirname, "globals.css"), "utf8");
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`));
  if (!m) throw new Error(`token --${name} not found`);
  return m[1].toLowerCase();
}

describe("manifest", () => {
  it("name ShefMeetsChef, short name, start_url /, scope /, display standalone", () => {
    const m = manifest();
    expect(m.name).toBe("ShefMeetsChef");
    expect(typeof m.short_name).toBe("string");
    expect(m.short_name!.length).toBeGreaterThan(0);
    expect(m.short_name!.length).toBeLessThanOrEqual(12);
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect((m.description ?? "").length).toBeGreaterThan(0);
  });

  it("theme colour cocoa and background colour cream from the brand tokens", () => {
    const m = manifest();
    expect(m.theme_color?.toLowerCase()).toBe(token("color-cocoa"));
    expect(m.background_color?.toLowerCase()).toBe(token("color-cream"));
  });

  it("icons 192 and 512 plus a maskable 512", () => {
    const icons = manifest().icons ?? [];
    const purposes = (p?: string) => (p ?? "any").split(/\s+/);
    const find = (size: string, purpose: string) =>
      icons.find((i) => i.sizes === size && purposes(i.purpose).includes(purpose));
    const i192 = find("192x192", "any");
    const i512 = find("512x512", "any");
    const mask = find("512x512", "maskable");
    expect(i192, "192 icon").toBeDefined();
    expect(i512, "512 icon").toBeDefined();
    expect(mask, "maskable 512 icon").toBeDefined();
    expect(i192!.src).toBe("/icons/192");
    expect(i512!.src).toBe("/icons/512");
    expect(mask!.src).toBe("/icons/512");
    for (const icon of icons) {
      expect(icon.type).toBe("image/png");
      // Every icon points at a size the icon route serves.
      expect(icon.src).toMatch(/^\/icons\/(192|512)$/);
    }
  });
});
