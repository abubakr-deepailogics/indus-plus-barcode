import { requirePermission } from "@/lib/require-session";
import { HttpError } from "@/lib/http-error";
import { withRoute } from "@/lib/logger/with-route";
import { getAuditEntry } from "@/features/audit-log/services/audit-log.service";

export const dynamic = "force-dynamic";

export const GET = withRoute(async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requirePermission("administration", "audit-log", "read");
  const { id } = await params;
  if (!/^\d{1,19}$/.test(id)) throw new HttpError("Invalid audit id.", 400);
  const entry = await getAuditEntry(id);
  if (!entry) throw new HttpError("Audit entry not found.", 404);
  return Response.json(entry);
});
