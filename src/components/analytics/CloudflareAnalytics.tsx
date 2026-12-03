"use client";
// Cloudflare Web Analytics (cookieless). Decided once, on the first page of a visit: only a public
// first page (see isTrackedPath) loads the beacon, and spa false means client-side navigation is
// never reported, so private pages are never counted.
import { usePathname } from "next/navigation";
import { useState } from "react";
import { isTrackedPath } from "@/lib/analytics/paths";

const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** Cloudflare Web Analytics beacon (cookieless), only when the first page is public. */
export default function CloudflareAnalytics() {
  const pathname = usePathname();
  // Only the first render's path counts; later navigations never change the decision.
  const [tracked] = useState(() => isTrackedPath(pathname ?? ""));
  const token = process.env.NEXT_PUBLIC_CF_ANALYTICS_TOKEN?.trim();
  if (!token || !tracked) return null;

  // React renders an async script once (deduplicated by src), on the server too.
  return <script async src={BEACON_SRC} data-cf-beacon={JSON.stringify({ token, spa: false })} />;
}
