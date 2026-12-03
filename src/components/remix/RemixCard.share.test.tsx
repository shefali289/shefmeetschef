import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RemixCardData } from "@/lib/remix/types";

/*
 * Contract (task 4 slice B): a public (approved) <RemixCard> shows <ShareButton> for its own page:
 * url "<site>/remixes/<id>" (absolute), storyUrl "/remixes/<id>/story". The owner's own pending
 * or hidden cards (ownStatus "pending" | "hidden") show no Share and no story link, since those
 * pages and images 404 for everyone else.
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
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { canShare?: unknown }).canShare;
});

describe("RemixCard Share", () => {
  it("approved public cards show Share for /remixes/<id>", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shef.example");
    const share = vi.fn(async () => {});
    Object.defineProperty(navigator, "share", { value: share, configurable: true, writable: true });
    const user = userEvent.setup();

    render(<RemixCard remix={card()} signedIn returnTo="/remixes" />);
    expect(screen.getByRole("link", { name: /download story image/i })).toHaveAttribute("href", `/remixes/${REMIX}/story`);

    await user.click(screen.getByRole("button", { name: /^share/i }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    const arg = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(arg.url).toMatch(new RegExp(`^https?://[^/]+/remixes/${REMIX}$`));
    // the share text never carries the changes text
    expect(JSON.stringify(arg)).not.toContain("oat milk");

    // signed out, it is still public: Share is there too
    const { unmount } = render(<RemixCard remix={card({ id: "44444444-4444-4444-8444-444444444444" })} signedIn={false} returnTo="/remixes" />);
    expect(screen.getAllByRole("link", { name: /download story image/i }).map((a) => a.getAttribute("href"))).toContain(
      "/remixes/44444444-4444-4444-8444-444444444444/story",
    );
    unmount();
  });

  it("own pending or hidden cards do not", () => {
    for (const ownStatus of ["pending", "hidden"] as const) {
      const { unmount } = render(<RemixCard remix={card()} signedIn ownStatus={ownStatus} returnTo="/recipes/masala-chai" />);
      expect({ ownStatus, share: screen.queryByRole("button", { name: /^share/i }) }).toEqual({ ownStatus, share: null });
      expect(screen.queryByRole("link", { name: /download story image/i })).toBeNull();
      expect(document.querySelector(`a[href*="/story"]`)).toBeNull();
      unmount();
    }
  });
});
