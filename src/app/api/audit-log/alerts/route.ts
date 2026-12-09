import { requirePermission } from "@/lib/require-session";
import { HttpError } from "@/lib/http-error";
import { withRoute } from "@/lib/logger/with-route";
import { summarizeOutsideAppChanges } from "@/features/audit-log/services/audit-log.service";

export const dynamic = "force-dynamic";

const WINDOW_DAYS = 7;

// Needs the Audit Log permission (Administration) or admin. Row changes made outside the app (SSMS, scripts) in the last
// 7 days; with ?after=<auditId>, only those newer than what the viewer has
// already marked as seen.
export const GET = withRoute(async function GET(request: Request) {
  await requirePermission("administration", "audit-log", "read");
  const after = new URL(request.url).searchParams.get("after");
  if (after && !/^\d{1,19}$/.test(after)) throw new HttpError('"after" must be an audit id.', 400);
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const { total, latestAuditId } = await summarizeOutsideAppChanges(since, after);
  return Response.json({ outsideAppChanges: total, latestAuditId, windowDays: WINDOW_DAYS, since: since.toISOString() });
});
