import { randomUUID } from "crypto";
import { getPool } from "@/lib/db";
import { buildCouponCards } from "@/features/qr-code-generation/services/coupon-pairing.service";
import {
  registerCoupons,
  countCoupons,
  listCoupons,
} from "@/features/qr-code-generation/services/coupon-registration.service";
import { snapshotWorkOrderBulletin } from "@/features/order-style-bulletin/services/style-bulletin-snapshot.service";
import { saveManualCouponCutDetails } from "@/features/qr-code-generation/services/manual-coupon-cut-detail.service";
import { hasPieceRate } from "@/features/qr-code-generation/services/piece-rate";
import {
  findUnapprovedBundleIds,
  hasApprovedBundles,
} from "@/features/cut-planning/services/cut-report-bundle.service";
import {
  isCouponDepartment,
  type CouponDepartment,
  usesManualCouponCutDetails,
} from "@/lib/department-classification";
import { readScanDateRange } from "@/lib/scan-date-range";
import type {
  BundleDetailRow,
  OperationsDetailRow,
} from "@/features/qr-code-generation/types";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

interface GenerateCouponsRequestBody {
  workOrder: string;
  bundles: BundleDetailRow[];
  operations: OperationsDetailRow[];
  generatedBy?: string;
  department?: string;
  manualCutDetails?: boolean;
}

// Registers coupon identities in the DB only — no PDF render, no PDF
// storage. Printing is a separate step (POST /api/qr-code-generation/pdf)
// that renders whatever is already registered.
//
// Streams newline-delimited JSON progress lines over the response body
// instead of one final Response.json — a large work order's registration
// runs several chunked round trips (see registerCoupons), and this lets the
// UI show live progress without switching off POST (the request body is a
// JSON payload, not query params, so GET/EventSource isn't an option).
// Validation still happens up front and still returns a plain JSON error
// response — the stream only starts once there's actually work to stream.
export const POST = withRoute(async function POST(request: Request) {
  const body = (await request.json()) as Partial<GenerateCouponsRequestBody>;
  const { workOrder, bundles, operations, generatedBy, manualCutDetails } =
    body;
  const department = (body.department || "sewing").trim().toLowerCase();

  if (!workOrder || !Array.isArray(bundles) || !Array.isArray(operations)) {
    return Response.json(
      { error: "workOrder, bundles, and operations are all required." },
      { status: 400 },
    );
  }

  if (!isCouponDepartment(department)) {
    return Response.json(
      {
        error:
          "department must be one of: cutting, sewing, washing, finishing, gdp.",
      },
      { status: 400 },
    );
  }

  const selectedBundles = bundles.filter((b) => b.sel);
  const selectedOperations = operations.filter((op) => op.lastOpSection);
  if (selectedBundles.length === 0 || selectedOperations.length === 0) {
    return Response.json(
      { error: "No bundles or operations selected to generate." },
      { status: 400 },
    );
  }
  // The page never lists zero-rate operations; refuse them if sent anyway.
  const zeroRateOpNos = selectedOperations
    .filter((op) => !hasPieceRate(op.rate))
    .map((op) => op.opNo);
  if (zeroRateOpNos.length > 0) {
    return Response.json(
      {
        error: `Operations with Piece Rate 0 don't get coupons: ${zeroRateOpNos.slice(0, 10).join(", ")}${zeroRateOpNos.length > 10 ? ` (+${zeroRateOpNos.length - 10} more)` : ""}.`,
      },
      { status: 400 },
    );
  }
  if (manualCutDetails) {
    if (!usesManualCouponCutDetails(department)) {
      return Response.json(
        {
          error:
            "Manual bundle details are available only for Washing and Finishing.",
        },
        { status: 400 },
      );
    }
    const invalidBundle = selectedBundles.find(
      (bundle) =>
        !bundle.cutNo?.trim() ||
        !bundle.bundleNo?.trim() ||
        !Number.isInteger(Number(bundle.pcs)) ||
        Number(bundle.pcs) <= 0,
    );
    if (invalidBundle) {
      return Response.json(
        {
          error:
            "Every selected manual bundle needs a Cut No., Bundle No., and Pcs greater than 0.",
        },
        { status: 400 },
      );
    }

    const bundleNos = selectedBundles.map((bundle) =>
      bundle.bundleNo.trim().toLocaleLowerCase(),
    );
    if (new Set(bundleNos).size !== bundleNos.length) {
      return Response.json(
        { error: "Manual Bundle No. values must be unique." },
        { status: 400 },
      );
    }
  }

  // Once any of a sewing work order's Cut Report bundles is approved, Cut
  // Report is its bundle source and every selected bundle must be approved
  // there. Until then its bundles come from indusPlus and need no approval.
  // The client list is already filtered, but never trust it: re-check in the DB.
  if (department === "sewing" && !manualCutDetails) {
    try {
      const unapproved = (await hasApprovedBundles(workOrder))
        ? await findUnapprovedBundleIds(
            workOrder,
            selectedBundles.map((bundle) => String(bundle.bundleNo ?? "")),
          )
        : [];
      if (unapproved.length > 0) {
        return Response.json(
          {
            error: `Approve these bundles in Cut Report before generating coupons: ${unapproved.slice(0, 10).join(", ")}${unapproved.length > 10 ? ` (+${unapproved.length - 10} more)` : ""}. If Cut Report bundles were approved after this work order was opened, reload it.`,
          },
          { status: 409 },
        );
      }
    } catch (error) {
      logger.error("Cut Report approval check failed:", error);
      return Response.json(
        { error: "Unable to verify Cut Report approval. Please try again." },
        { status: 500 },
      );
    }
  }

  const cards = buildCouponCards(selectedBundles, selectedOperations);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(JSON.stringify(line) + "\n"));
      };
      try {
        const pool = await getPool("pitSystem");
        const insertedBy = generatedBy || "system";
        // One shared id for this entire "Generate Coupons" action — stamped
        // on every dbo.QrCode_Coupon row it creates AND on every
        // style-bulletin/cut-detail snapshot row it touches, so all three
        // tables' rows from this one run can be found later by this one id.
        const generationId = randomUUID();
        if (manualCutDetails) {
          await saveManualCouponCutDetails(
            pool,
            workOrder,
            department as CouponDepartment,
            selectedBundles,
          );
        }
        const { insertedCount, newBundleNos, newOpNos } = await registerCoupons(
          pool,
          workOrder,
          cards,
          insertedBy,
          generationId,
          (done, total) => {
            send({ done, total });
          },
          department as CouponDepartment,
        );
        const couponCount = await countCoupons(
          pool,
          workOrder,
          department as CouponDepartment,
        );

        // Snapshot into the pitSystem-owned style-bulletin/cut-detail tables
        // so reports can read them locally (see
        // style-bulletin-snapshot.service.ts) — scoped to exactly the
        // bundles/operations that got a new coupon this run (newBundleNos/
        // newOpNos from registerCoupons), not the whole selection. A
        // selection can mix newly-added bundles/operations with ones already
        // generated in an earlier run (e.g. adding Cut 3 to an
        // already-generated Cut 1 + one operation); re-snapshotting the
        // already-generated part on every re-run would append a duplicate
        // copy of the same rows each time. If nothing in this run was new
        // (insertedCount 0, the "already exists" case), there's nothing to
        // snapshot at all. Best-effort: coupons are already registered and
        // are the source of truth, so a snapshot failure must not fail the
        // whole generation run.
        if (insertedCount > 0) {
          try {
            await snapshotWorkOrderBulletin(
              workOrder,
              newOpNos,
              newBundleNos,
              insertedBy,
              generationId,
              department as CouponDepartment,
            );
          } catch (snapshotErr) {
            logger.error("Style bulletin snapshot error:", snapshotErr);
          }
        }

        send({
          done: cards.length,
          total: cards.length,
          status: "complete",
          cardCount: cards.length,
          insertedCount,
          alreadyExistedCount: cards.length - insertedCount,
          couponCount,
        });
      } catch (err: unknown) {
        // Headers are already committed once the stream starts, so an
        // error here can't fall back to a JSON error response/status code
        // the way the old non-streaming handler did — it goes in-band as a
        // final line instead.
        logger.error("Coupon registration error:", err);
        const message =
          err instanceof Error ? err.message : "Internal Server Error";
        send({ status: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson" },
  });
});

// Paginated list of registered coupons — a work order can have thousands,
// so this is always page-scoped, never a full dump. Without work_order it
// lists every work order's coupons (Coupon Tracing's default view); cut/
// bundle ranges are per-work-order numbering, so they still require one.
export const GET = withRoute(async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const workOrder = searchParams.get("work_order") || "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number(searchParams.get("page_size")) || DEFAULT_PAGE_SIZE),
  );
  const fromBundle = searchParams.get("from_bundle") || undefined;
  const toBundle = searchParams.get("to_bundle") || undefined;
  const opNo = searchParams.get("op_no") || undefined;
  const section = searchParams.get("section") || undefined;
  const scannedParam = searchParams.get("is_scanned");
  const isScanned = scannedParam === null ? undefined : scannedParam === "true";
  const fromCut = searchParams.get("from_cut") || undefined;
  const toCut = searchParams.get("to_cut") || undefined;
  const employeeCode = searchParams.get("employee_code") || undefined;
  const department = (searchParams.get("department") || "sewing")
    .trim()
    .toLowerCase();
  const scanDateRange = readScanDateRange(
    searchParams.get("scanned_from"),
    searchParams.get("scanned_to"),
  );
  if ("error" in scanDateRange) {
    return Response.json({ error: scanDateRange.error }, { status: 400 });
  }

  if (!workOrder && (fromBundle || toBundle || fromCut || toCut)) {
    return Response.json(
      { error: "Cut and bundle ranges require a work_order." },
      { status: 400 },
    );
  }
  if (!isCouponDepartment(department)) {
    return Response.json(
      {
        error:
          "department must be one of: cutting, sewing, washing, finishing, gdp.",
      },
      { status: 400 },
    );
  }

  try {
    const pool = await getPool("pitSystem");
    const { rows, total } = await listCoupons(pool, workOrder, page, pageSize, {
      fromBundle,
      toBundle,
      opNo,
      section,
      isScanned,
      fromCut,
      toCut,
      employeeCode,
      department: department as CouponDepartment,
      ...scanDateRange,
    });
    return Response.json({ coupons: rows, total, page, pageSize });
  } catch (err: unknown) {
    logger.error("Coupon list error:", err);
    const message =
      err instanceof Error ? err.message : "Internal Server Error";
    return Response.json({ error: message }, { status: 500 });
  }
});
