/* eslint-disable no-console -- dev console mirror for browser errors. */
import { sanitize } from "./sanitize";

// Browser-side error reporting: sends the error to /api/client-errors, which
// writes it to the server's error log. Use in "use client" code instead of
// console.error:
//
//   reportClientError("Batch scan failed", err);

export const CLIENT_ERRORS_ENDPOINT = "/api/client-errors";
// A component stuck in an error loop must not flood the server.
const MAX_REPORTS_PER_PAGE_LOAD = 20;
let sent = 0;

export function reportClientError(message: string, error?: unknown, extra?: Record<string, unknown>): void {
  if (process.env.NODE_ENV !== "production") console.error(message, error ?? "", extra ?? "");
  // A cancelled fetch (unmount, new search) is not an error.
  if ((error as { name?: unknown } | undefined)?.name === "AbortError") return;
  if (typeof window === "undefined" || sent >= MAX_REPORTS_PER_PAGE_LOAD) return;
  sent += 1;

  const body = JSON.stringify({
    message,
    err: sanitize(error),
    extra: sanitize(extra),
    url: window.location.href,
  });
  // keepalive: still delivered if the page is navigating away.
  fetch(CLIENT_ERRORS_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {
    // Server unreachable: nothing more we can do from here.
  });
}
