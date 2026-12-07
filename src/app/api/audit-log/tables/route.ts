import { requireAdminSession } from "@/lib/require-session";
import { withRoute } from "@/lib/logger/with-route";
import { listAuditedTables } from "@/features/audit-log/services/audit-log.service";

export const dynamic = "force-dynamic";

export const GET = withRoute(async function GET() {
  await requireAdminSession();
  return Response.json(await listAuditedTables());
});
