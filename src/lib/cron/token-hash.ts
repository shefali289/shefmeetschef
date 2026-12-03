// The sha256 (hex) of INSTAGRAM_ACCESS_TOKEN kept beside the stored token, so a new env token
// (pasted into Netlify) is noticed and replaces the stored one.
import "server-only";
import { createHash } from "node:crypto";

export function envTokenSha256(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
