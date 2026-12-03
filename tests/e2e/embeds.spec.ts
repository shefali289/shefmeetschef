import { expect, test } from "@playwright/test";

/*
 * Task 4 CI: Lighthouse best-practices failed on /recipes/masala-chai because the Instagram embed
 * loaded on page load (third-party cookies, Meta console errors). Embeds are now click-to-load.
 * Third-party hosts are aborted so the test runs offline and never really talks to Meta or Google.
 */

const THIRD_PARTY = /(^|\.)(instagram\.com|cdninstagram\.com|fbcdn\.net|facebook\.com|youtube\.com|youtube-nocookie\.com|ytimg\.com|googlevideo\.com)$/i;

function isThirdParty(url: string): boolean {
  try {
    return THIRD_PARTY.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

test("masala chai: no embed iframe or Instagram/YouTube request until play is clicked", async ({ page }) => {
  const thirdPartyRequests: string[] = [];
  page.on("request", (req) => {
    if (isThirdParty(req.url())) thirdPartyRequests.push(req.url());
  });
  await page.route((url) => isThirdParty(url.toString()), (route) => route.abort());

  await page.goto("/recipes/masala-chai");
  await page.waitForLoadState("networkidle");

  const play = page.getByRole("button", { name: /^play the instagram reel: masala chai$/i });
  await play.scrollIntoViewIfNeeded();
  await expect(play).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByText(/loads? content from Instagram/i).first()).toBeVisible();

  const box = await play.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);

  // Let any lazy work settle, then prove nothing third-party was requested.
  await page.waitForTimeout(500);
  expect(thirdPartyRequests).toEqual([]);

  const firstThirdParty = page.waitForRequest((req) => isThirdParty(req.url()));
  await play.click();
  const frame = page.locator('iframe[title="Instagram reel: Masala Chai"]');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveAttribute("src", /^https:\/\/www\.instagram\.com\/reel\/[^/]+\/embed$/);
  await expect(page.getByRole("button", { name: /^play the instagram reel/i })).toHaveCount(0);
  // The iframe only reaches out after the click (the request is aborted by the route above).
  const req = await firstThirdParty;
  expect(new URL(req.url()).hostname).toMatch(/instagram\.com$/);
});
