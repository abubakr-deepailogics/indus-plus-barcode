import {
  approveGeneratedBundle,
  approveGeneratedCut,
  approveGeneratedCuts,
  unapproveGeneratedCuts,
  softDeleteGeneratedCuts,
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
    if (Array.isArray(body?.cutNos)) {
      // All-or-nothing: one transaction for every selected Cut.
      return Response.json({ cuts: await softDeleteGeneratedCuts(workOrder, body.cutNos, "system") });
    }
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

// Approves one bundle ({ workOrder, reportRowId }), every active bundle of a
// Cut ({ workOrder, cutNo }), or of several Cuts atomically ({ workOrder, cutNos }). Only approved bundles reach Coupon Generation.
// With action: "unapprove" it reverses that instead (refused while the
// bundles have active coupons).
export const PATCH = withRoute(async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const workOrder = typeof body?.workOrder === "string" ? body.workOrder : "";
    if (body?.action === "unapprove" && Array.isArray(body?.cutNos)) {
      return Response.json({ cuts: await unapproveGeneratedCuts(workOrder, body.cutNos) });
    }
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
    if (Array.isArray(body?.cutNos)) {
      return Response.json({ cuts: await approveGeneratedCuts(workOrder, body.cutNos, approvedBy) });
    }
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
