import { HttpError } from "@/lib/http-error";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { runWithRequestContext, type RequestContext } from "./context";
import { logger } from "./index";
import { REQUEST_ID_HEADER, resolveRequestId } from "./request-id";

/** Value of one cookie from a Cookie header ("a=1; b=2"), or undefined. */
export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

/** Signed-in user from the session cookie, for attribution only. Never throws. */
function sessionFromCookie(cookieHeader: string | null) {
  try {
    return verifySessionToken(readCookie(cookieHeader, SESSION_COOKIE_NAME));
  } catch (err) {
    // e.g. SESSION_SECRET missing: don't take every route down over attribution.
    logger.error("Could not read the session cookie for attribution", err);
    return null;
  }
}

function withRequestIdHeader(response: Response, requestId: string): Response {
  try {
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  } catch {
    // Headers are immutable on some responses (e.g. a proxied fetch()). Copy.
    const headers = new Headers(response.headers);
    headers.set(REQUEST_ID_HEADER, requestId);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}

/**
 * Wraps every Route Handler:
 * - sets the request context (requestId, user, ip) so errors logged anywhere
 *   during the request are attributed to it,
 * - turns a thrown HttpError/AuthError into `{ error }` with its status,
 * - logs any other thrown error and returns a 500 with the requestId, without
 *   leaking SQL or stack traces to the client,
 * - echoes `x-request-id` on the response.
 *
 *   export const GET = withRoute(async function GET(request: Request) { ... });
 */
export function withRoute<Req extends Request, Rest extends unknown[]>(
  handler: (request: Req, ...rest: Rest) => Response | Promise<Response>,
): (request: Req, ...rest: Rest) => Promise<Response> {
  return async function routeHandler(request: Req, ...rest: Rest): Promise<Response> {
    const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));
    // Attribute the request to the signed-in user on EVERY route, not only the
    // ones that call getSession(): the audit triggers and the error log read
    // the user from this context. Signature check only (no DB lookup) — this
    // is attribution, not authorization; getSession() still re-checks the
    // account where a route requires it.
    const session = sessionFromCookie(request.headers.get("cookie"));
    const context: RequestContext = {
      requestId,
      method: request.method,
      path: new URL(request.url).pathname,
      // ponytail: Next only fills x-forwarded-for when the client didn't send
      // one, so this can be faked until a reverse proxy overwrites it.
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || undefined,
      userAgent: request.headers.get("user-agent") ?? undefined,
      ...(session && { userId: session.userId, userEmail: session.email }),
    };

    return runWithRequestContext(context, async () => {
      let response: Response;
      try {
        response = await handler(request, ...rest);
      } catch (err) {
        if (err instanceof HttpError) {
          response = Response.json({ error: err.message }, { status: err.status });
        } else {
          logger.error("Unhandled error in route handler", err);
          response = Response.json({ error: "Internal server error.", requestId }, { status: 500 });
        }
      }
      return withRequestIdHeader(response, requestId);
    });
  };
}
