// Which first page loads may load the cookieless analytics beacon. An allow-list of public pages:
// anything private (cookbook, settings, admin, sign-in, outside "reel-" recipes, remix forms) or
// unknown is never tracked. Client-safe.
import { LEGAL_PAGES } from "@/lib/legal";
import { UUID_RE } from "@/lib/uuid";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXACT = new Set(["/", "/recipes", "/remixes", "/challenges", ...LEGAL_PAGES.map((p) => p.href)]);

/** True when a first page load on this path may load the cookieless analytics beacon. */
export function isTrackedPath(pathname: string): boolean {
  if (!pathname.startsWith("/") || pathname.startsWith("//")) return false;
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (EXACT.has(path)) return true;

  const [, section, id, ...rest] = path.split("/");
  if (rest.length > 0 || id === undefined) return false;
  if (section === "recipes") return SLUG.test(id) && !id.startsWith("reel-");
  if (section === "remixes" || section === "challenges") return UUID_RE.test(id);
  return false;
}
