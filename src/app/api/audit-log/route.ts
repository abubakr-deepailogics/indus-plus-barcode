import { requirePermission } from "@/lib/require-session";
import { HttpError } from "@/lib/http-error";
import { withRoute } from "@/lib/logger/with-route";
import { listAuditLog } from "@/features/audit-log/services/audit-log.service";
import type { AuditLogFilters } from "@/features/audit-log/types";

export const dynamic = "force-dynamic";

function text(params: URLSearchParams, name: string, max: number): string | undefined {
  const value = params.get(name)?.trim();
  if (!value) return undefined;
  if (value.length > max) throw new HttpError(`"${name}" is too long.`, 400);
  return value;
}

function instant(params: URLSearchParams, name: string): string | undefined {
  const value = params.get(name);
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(`"${name}" must be a date-time.`, 400);
  return date.toISOString();
}

// Needs the Audit Log permission (Administration) or admin: the log holds emails and IP addresses.
export const GET = withRoute(async function GET(request: Request) {
  await requirePermission("administration", "audit-log", "read");
  const params = new URL(request.url).searchParams;

  const filters: AuditLogFilters = {
    from: instant(params, "from"),
    to: instant(params, "to"),
    table: text(params, "table", 128),
    action: text(params, "action", 30),
    user: text(params, "user", 256),
    recordId: text(params, "recordId", 100),
    outsideApp: params.get("outsideApp") === "1",
  };
  if (filters.from && filters.to && filters.from >= filters.to) {
    throw new HttpError('"from" must be before "to".', 400);
  }
  const pageParam = params.get("page") ?? "1";
  if (!/^\d{1,7}$/.test(pageParam) || Number(pageParam) < 1) throw new HttpError('"page" must be a positive number.', 400);

  return Response.json(await listAuditLog(filters, Number(pageParam)));
});
