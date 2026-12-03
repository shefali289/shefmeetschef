import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { RemixCardData } from "@/lib/remix/types";

/*
 * Task 4 review (nit 8, and blocking 2 for lists):
 * - The owner's own approved remix (ownStatus "approved") is public, so it shows Share with
 *   storyUrl /remixes/<id>/story. Pending and hidden still do not (RemixCard.share.test.tsx).
 * - In a list, cards do not fetch their story PNGs on mount (a page of 24 cards would fetch 24
 *   images); the ShareButton preloads on pointerenter or focus instead (preload="intent").
 */

vi.mock("server-only", () => ({}));
vi.mock("next/image", () => import("@/test/next-image-mock"));
vi.mock("@/app/remixes/actions", () => ({
  deleteRemix: vi.fn(async () => ({ ok: true })),
  toggleLike: vi.fn(async () => ({ ok: true, liked: true })),
}));
vi.mock("@/app/remixes/report-actions", () => ({ reportRemix: vi.fn(async () => ({ ok: true })) }));

import RemixCard from "./RemixCard";

const REMIX = "33333333-3333-4333-8333-333333333333";
const card = (over: Partial<RemixCardData> = {}): RemixCardData => ({
  id: REMIX,
  recipeId: "11111111-1111-4111-8111-111111111111",
  recipeSlug: "masala-chai",
  recipeTitle: "Masala Chai",
  challengeId: null,
  changes: "Used oat milk.",
  authorName: "Priya",
  likeCount: 2,
  createdAt: "2026-11-18T01:00:00Z",
  photoUrl: "https://abc.supabase.co/storage/v1/object/sign/remix-photos/u/p.jpg?token=t",
  liked: false,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ["share", "canShare"]) delete (navigator as unknown as Record<string, unknown>)[key];
});

const flush = () => act(async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
});

describe("RemixCard Share (review)", () => {
  it("the owner's own approved remix shows Share", () => {
    render(<RemixCard remix={card()} signedIn ownStatus="approved" returnTo="/recipes/masala-chai" />);
    expect(screen.getByRole("button", { name: /^share/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /download story image/i })).toHaveAttribute("href", `/remixes/${REMIX}/story`);
  });

  it("does not fetch the story on mount, only on pointerenter or focus of Share", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => ({ ok: true, status: 200, blob: async () => new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" }) }));
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(navigator, "share", { value: vi.fn(async () => {}), configurable: true, writable: true });
    Object.defineProperty(navigator, "canShare", { value: vi.fn(() => true), configurable: true, writable: true });

    render(<RemixCard remix={card()} signedIn returnTo="/remixes" />);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.pointerEnter(screen.getByRole("button", { name: /^share/i }));
    await flush();
    expect(fetchMock.mock.calls.map(([u]) => String(u))).toContain(`/remixes/${REMIX}/story`);
  });
});
