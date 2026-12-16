import type { Instrumentation } from "next";

// Server-side error hooks. The logger uses node:fs, so it only loads in the
// Node.js runtime.

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerProcessHandlers } = await import("@/lib/logger/process");
  registerProcessHandlers();
  // Nightly audit log retention + "changed outside the app" warning.
  const { scheduleAuditMaintenance } = await import("@/features/audit-log/services/audit-maintenance.service");
  scheduleAuditMaintenance();
}

// Errors Next.js catches itself: Server Component render failures, server
// actions, proxy. Route handlers wrapped in withRoute log their own errors.
// For render errors, err.digest is the "Ref:" the error page shows the user.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { logger } = await import("@/lib/logger");
  const requestId = request.headers["x-request-id"];
  logger.error("Unhandled server error", {
    err,
    requestId: Array.isArray(requestId) ? requestId[0] : requestId,
    method: request.method,
    path: request.path,
    routePath: context.routePath,
    routeType: context.routeType,
  });
};
