import { requireAdminSession } from "@/lib/require-session";
import { withRoute } from "@/lib/logger/with-route";
import { summarizeOutsideAppChanges } from "@/features/audit-log/services/audit-log.service";

export const dynamic = "force-dynamic";

const WINDOW_DAYS = 7;

// Admin only. Row changes made outside the app (SSMS, scripts) in the last 7 days.
export const GET = withRoute(async function GET() {
  await requireAdminSession();
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const { total } = await summarizeOutsideAppChanges(since);
  return Response.json({ outsideAppChanges: total, windowDays: WINDOW_DAYS, since: since.toISOString() });
});
