import { cookies } from "next/headers";
import { logger } from "@/lib/logger";
import { getRequestContext, setRequestUser } from "@/lib/logger/context";
import { sanitize } from "@/lib/logger/sanitize";
import { withRoute } from "@/lib/logger/with-route";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
// ponytail: one process-wide cap instead of per-client limits. Spoofed
// IPs/headers can't get around it; a flood only drops reports for a minute.
const MAX_REPORTS_PER_MINUTE = 120;
let windowStart = 0;
let windowCount = 0;

function takeSlot(now = Date.now()): boolean {
  if (now - windowStart > 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount <= MAX_REPORTS_PER_MINUTE;
}

// Browser error reports (see src/lib/logger/client.ts). Unauthenticated on
// purpose so errors on /login are captured too; the session cookie, if any,
// only attributes the report (signature check, no DB round-trip).
export const POST = withRoute(async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return Response.json({ error: "Report too large." }, { status: 413 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return Response.json({ error: "Report too large." }, { status: 413 });
  if (!takeSlot()) return new Response(null, { status: 429 });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const session = verifySessionToken((await cookies()).get(SESSION_COOKIE_NAME)?.value);
  if (session) setRequestUser({ userId: session.userId, email: session.email });

  const message = typeof body.message === "string" && body.message ? body.message.slice(0, 500) : "(no message)";
  logger.error(`client: ${message}`, {
    source: "client",
    page: typeof body.url === "string" ? body.url.slice(0, 500) : undefined,
    userAgent: getRequestContext()?.userAgent?.slice(0, 300),
    clientError: sanitize(body.err),
    extra: sanitize(body.extra),
  });
  return new Response(null, { status: 204 });
});
