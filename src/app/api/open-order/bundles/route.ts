import {
  approveGeneratedBundle,
  approveGeneratedCut,
  softDeleteGeneratedBundle,
  softDeleteGeneratedCut,
  unapproveGeneratedBundles,
} from "@/features/cut-planning/services/cut-report-bundle.service";
import { withRoute } from "@/lib/logger/with-route";

export const dynamic = "force-dynamic";

const errorStatus = (message: string) => (/required|valid/i.test(message) ? 400 : 409);

export const DELETE = withRoute(async function DELETE(request: Request) {
  try {
    const body = await request.json();
    const workOrder = typeof body?.workOrder === "string" ? body.workOrder : "";
    if (typeof body?.cutNo === "string") {
      const result = await softDeleteGeneratedCut(workOrder, body.cutNo, "system");
      return Response.json(result);
    }
    const reportRowId = Number(body?.reportRowId);
    const result = await softDeleteGeneratedBundle(workOrder, reportRowId, "system");
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to delete the Cut Report bundle.";
    return Response.json({ error: message }, { status: errorStatus(message) });
  }
});

// Approves one bundle ({ workOrder, reportRowId }) or every active bundle of a
// Cut ({ workOrder, cutNo }). Only approved bundles reach Coupon Generation.
// With action: "unapprove" it reverses that instead (refused while the
// bundles have active coupons).
export const PATCH = withRoute(async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const workOrder = typeof body?.workOrder === "string" ? body.workOrder : "";
    if (body?.action === "unapprove") {
      const result = await unapproveGeneratedBundles(
        workOrder,
        typeof body?.cutNo === "string"
          ? { cutNo: body.cutNo }
          : { reportRowId: Number(body?.reportRowId) },
      );
      return Response.json(result);
    }
    const approvedBy =
      typeof body?.approvedBy === "string" && body.approvedBy.trim()
        ? body.approvedBy.trim().slice(0, 256)
        : "system";
    if (typeof body?.cutNo === "string") {
      const result = await approveGeneratedCut(workOrder, body.cutNo, approvedBy);
      return Response.json(result);
    }
    const reportRowId = Number(body?.reportRowId);
    const result = await approveGeneratedBundle(workOrder, reportRowId, approvedBy);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update Cut Report bundle approval.";
    return Response.json({ error: message }, { status: errorStatus(message) });
  }
});
