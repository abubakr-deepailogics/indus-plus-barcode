import {
  buildWageData,
  validateTenure,
} from "@/features/wages/services/wage-builder.service";
import { findOverlappingWage } from "@/features/wages/services/wage-lock.service";
import { isCouponDepartment, type CouponDepartment } from "@/lib/department-classification";
import { requirePermission } from "@/lib/require-session";
import type { PermissionDepartment } from "@/features/auth/types";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

function wagePermissionDepartment(department: CouponDepartment): PermissionDepartment {
  return department === "washing" || department === "finishing" ? department : "sewing";
}

// ── GET /api/wages/preview?from=yyyy-MM-dd&to=yyyy-MM-dd ─────────────────────
// What the create-wages modal shows before locking a tenure: how many orders
// and coupons it covers, and what it totals. Runs the same builder POST does,
// so the confirmed numbers are the written ones.
export const GET = withRoute(async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  const tenure = validateTenure(searchParams.get("from"), searchParams.get("to"));
  const department = (searchParams.get("department") || "sewing").trim().toLowerCase();
  if (!tenure.ok) {
    return Response.json({ error: tenure.error }, { status: 400 });
  }
  if (!isCouponDepartment(department)) {
    return Response.json({ error: "Invalid department." }, { status: 400 });
  }
  await requirePermission(wagePermissionDepartment(department), "wages", "create");

  try {
    // Surfaced as part of the preview so the modal can warn before the user
    // commits, rather than failing them at the confirm step.
    const overlap = await findOverlappingWage(tenure.from, tenure.to, department as CouponDepartment);

    const built = await buildWageData(tenure.from, tenure.to, department as CouponDepartment);
    if (!built.ok) {
      return Response.json({ error: built.error }, { status: built.status });
    }

    return Response.json({
      from: tenure.from,
      to: tenure.to,
      ...built.preview,
      overlap: overlap
        ? { wageId: overlap.wageId, title: overlap.title, from: overlap.from, to: overlap.to }
        : null,
    });
  } catch (err: unknown) {
    logger.error("GET /api/wages/preview error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "Internal Server Error" },
      { status: 500 },
    );
  }
});
