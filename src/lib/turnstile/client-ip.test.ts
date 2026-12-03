import { describe, expect, it } from "vitest";
import { clientIp } from "./client-ip";

/*
 * Task 4 slice D contract (src/lib/turnstile/client-ip.ts):
 *   clientIp(headers) -> the visitor's IP for Turnstile's remoteip, or null.
 *   Prefers Netlify's x-nf-client-connection-ip, then the first (left-most) x-forwarded-for entry.
 *   Values are trimmed; anything that is not an IPv4 or IPv6 address is ignored (null), so a
 *   forged header cannot smuggle text into the siteverify request.
 */

const h = (init: Record<string, string>) => new Headers(init);

describe("clientIp", () => {
  it("prefers x-nf-client-connection-ip, then the first x-forwarded-for", () => {
    expect(clientIp(h({ "x-nf-client-connection-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe(
      "203.0.113.7",
    );
    expect(clientIp(h({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe("198.51.100.1");
    expect(clientIp(h({ "x-forwarded-for": "  198.51.100.2  " }))).toBe("198.51.100.2");
    expect(clientIp(h({ "x-nf-client-connection-ip": " 2001:db8::1 " }))).toBe("2001:db8::1");
    expect(clientIp(h({}))).toBeNull();
  });

  it("ignores values that are not IP addresses", () => {
    expect(clientIp(h({ "x-nf-client-connection-ip": "not-an-ip" }))).toBeNull();
    expect(clientIp(h({ "x-nf-client-connection-ip": "not-an-ip", "x-forwarded-for": "198.51.100.3" }))).toBe("198.51.100.3");
    expect(clientIp(h({ "x-forwarded-for": "evil&secret=x, 198.51.100.4" }))).toBeNull();
    expect(clientIp(h({ "x-forwarded-for": "" }))).toBeNull();
    expect(clientIp(h({ "x-forwarded-for": "1".repeat(200) }))).toBeNull();
  });
});
