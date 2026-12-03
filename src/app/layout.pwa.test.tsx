import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./globals.css", () => ({}));
vi.mock("next/font/google", () => {
  const font = () => ({ variable: "font-var", className: "font-class", style: { fontFamily: "x" } });
  return { Nunito: font, Great_Vibes: font, Caveat: font };
});

import type { Metadata, Viewport } from "next";
import * as layout from "./layout";

const metadata = layout.metadata as Metadata;
const viewport = (layout as Record<string, unknown>).viewport as Viewport | undefined;

/*
 * Contract: src/app/layout.tsx
 * - The manifest is linked: Next links src/app/manifest.ts automatically, or metadata.manifest is
 *   "/manifest.webmanifest".
 * - export const viewport sets themeColor to the cocoa brand token (string, or { color } entries).
 * - metadata.icons.apple points at an icon the /icons route serves (/icons/192 or /icons/512).
 */

function cocoa(): string {
  const css = readFileSync(resolve(__dirname, "globals.css"), "utf8");
  return css.match(/--color-cocoa:\s*(#[0-9a-fA-F]{3,8})\s*;/)![1].toLowerCase();
}

function urls(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return [value];
  if (value instanceof URL) return [value.pathname];
  if (Array.isArray(value)) return value.flatMap(urls);
  if (typeof value === "object" && "url" in (value as object)) return urls((value as { url: unknown }).url);
  return [];
}

describe("root layout (PWA)", () => {
  it("links the manifest and sets theme-color and apple-touch-icon", () => {
    const manifestFile = existsSync(resolve(__dirname, "manifest.ts"));
    const linked = manifestFile || metadata.manifest === "/manifest.webmanifest";
    expect(linked, "manifest is linked").toBe(true);

    expect(viewport, "layout exports viewport").toBeDefined();
    const theme = viewport!.themeColor;
    const colours = (Array.isArray(theme) ? theme.map((t) => t.color) : [theme]).map((c) => String(c).toLowerCase());
    expect(colours.length).toBeGreaterThan(0);
    for (const c of colours) expect(c).toBe(cocoa());

    const icons = metadata.icons as { apple?: unknown } | undefined;
    const apple = urls(icons?.apple);
    expect(apple.length, "apple-touch-icon is set").toBeGreaterThan(0);
    for (const u of apple) expect(u).toMatch(/^\/icons\/(192|512)$/);
  });
});
