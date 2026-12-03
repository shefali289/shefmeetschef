// Uptime check for UptimeRobot: answers "ok" with no env reads, no fetch and no database call.

// Runs on every request, so a green check means the server itself answers (not a cached copy).
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store" };

export function GET(): Response {
  return Response.json({ status: "ok" }, { headers: HEADERS });
}

export function HEAD(): Response {
  return new Response(null, { status: 200, headers: HEADERS });
}
