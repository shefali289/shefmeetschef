// The visitor's IP for Turnstile's optional remoteip field (server only: reads request headers).
import { isIP } from "node:net";

function ipOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed && isIP(trimmed) ? trimmed : null;
}

/** The visitor's IP from Netlify's headers, or null. Anything that is not an IP address is ignored. */
export function clientIp(headers: Headers): string | null {
  return (
    ipOrNull(headers.get("x-nf-client-connection-ip")) ?? ipOrNull(headers.get("x-forwarded-for")?.split(",")[0])
  );
}
