import {
  getPool,
  sql,
  WORKERS_VIEW,
  CUT_DETAIL_VIEW,
  CUT_DETAIL_SNAPSHOT_TABLE,
  STYLE_BULLETIN_SNAPSHOT_TABLE,
} from "@/lib/db";
import {
  usesManualCouponCutDetails,
  type CouponDepartment,
} from "@/lib/department-classification";
import { enrichCouponRows } from "@/features/coupon-scanning/services/coupon-enrichment.service";
import type {
  BundleReportItem,
  CouponReportItem,
  EmployeeBreakdownItem,
  OperationReportItem,
  ReportSearchMode,
  ReportSubject,
  ReportSummary,
  SectionReportItem,
  WorkOrderReportItem,
} from "../types";
import {
  findDummyEmployee,
  findDummyEmployeesByCodes,
} from "@/features/dummy-employees/services/dummy-employees.service";
import { compareSectionOrder } from "@/lib/section-order";
import { deriveWorkOrderPayment } from "../utils/work-order-payment";
import {
  fetchStyleBulletinTotalsByWorkOrder,
  type StyleBulletinTotals,
} from "@/features/order-style-bulletin/services/style-bulletin-totals.service";

// Server-only: builds the report summary for /api/reports/summary. Kept out
// of the route handler per the "route files stay thin" convention — this is
// the actual cross-server query + aggregation logic.

export type BuildReportSummaryResult =
  | { ok: true; data: ReportSummary }
  | { ok: false; status: number; error: string };

// Raw QrCode_Coupon shape needed by enrichCouponRows (WorkOrder/BundleNo/OpNo)
// plus EmployeeCode, which every mode needs for the employee breakdown and
// coupon trail regardless of what was searched.
interface RawCouponRow {
  CouponCode: string;
  WorkOrder: string;
  BundleNo: string;
  OpNo: string;
  EmployeeCode: string;
  ScannedAt: string | null;
  WageId?: number | null;
}

// Which QrCode_Coupon column scopes every query to the searched dimension.
// Everything downstream (aggregation, breakdowns, coupon trail) is
// identical across modes once this is decided. "section" has no column of
// its own on QrCode_Coupon (section is a style-bulletin attribute of the
// operation, resolved via OP_CODES_BY_SECTION below) — it still scopes on
// OpNo, just against a set of codes instead of one value.
const COLUMN_BY_MODE: Record<ReportSearchMode, string> = {
  employee: "EmployeeCode",
  workOrder: "WorkOrder",
  operation: "OpNo",
  section: "OpNo",
};

const IN_LIST_CHUNK_SIZE = 2000; // stays well under SQL Server's ~2100 parameter cap

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function buildInClause(
  req: sql.Request,
  prefix: string,
  values: string[],
): string {
  return values
    .map((v, i) => {
      req.input(`${prefix}${i}`, sql.NVarChar, v);
      return `@${prefix}${i}`;
    })
    .join(", ");
}

async function fetchIndusPlusBundleQtyByWorkOrder(
  req: sql.Request,
  inClause: string,
  department: CouponDepartment,
): Promise<{ WorkOrder: string; BundleQty: number | null }[]> {
  const result = await req.input("department", sql.NVarChar, department).query(`
    WITH Latest AS (
      SELECT
        [Work Order #] AS WorkOrder,
        TRY_CONVERT(decimal(18, 2), [Bundle Qty]) AS BundleQty,
        ROW_NUMBER() OVER (
          PARTITION BY [Work Order #], CAST([Bundle Id] AS NVARCHAR(50))
          ORDER BY InsertedAt DESC
        ) AS rn
      FROM ${CUT_DETAIL_SNAPSHOT_TABLE}
      WHERE IsDeleted = 0
        AND Department = @department
        AND [Work Order #] IN (${inClause})
    )
    SELECT WorkOrder, SUM(BundleQty) AS BundleQty
    FROM Latest
    WHERE rn = 1
    GROUP BY WorkOrder
  `);
  return result.recordset;
}

async function fetchLiveErpBundleQtyByWorkOrder(
  workOrders: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (workOrders.length === 0) return map;

  const pool = await getPool("indusPlus");
  for (const batch of chunk(workOrders, IN_LIST_CHUNK_SIZE)) {
    const req = pool.request();
    const inClause = buildInClause(req, "wo", batch);
    const result = await req.query(`
      SELECT [Work Order #] AS WorkOrder,
        SUM(TRY_CONVERT(decimal(18, 2), [Bundle Qty])) AS BundleQty
      FROM ${CUT_DETAIL_VIEW}
      WHERE [Work Order #] IN (${inClause})
      GROUP BY [Work Order #]
    `);
    for (const row of result.recordset as {
      WorkOrder: string;
      BundleQty: number | null;
    }[]) {
      const qty = Number(row.BundleQty);
      if (Number.isFinite(qty)) map.set(row.WorkOrder, qty);
    }
  }
  return map;
}

// A Work Order's report column is intended to show the quantity actually
// distributed into bundles, rather than its ERP order quantity. Washing and
// Finishing store those bundles locally in CutReport; non-sewing/non-manual
// departments use the PIT snapshot captured with coupon generation.
// Sewing's bundle source is per-work-order instead (see hasApprovedBundles
// in cut-report-bundle.service.ts): a work order stays on indusPlus until
// any of its Cut Report bundles is approved, at which point Cut Report
// (dbo.SewingCutReport) becomes its source for good. Mirror that same
// per-work-order switch here: while unapproved, read the live ERP
// cut-detail view (not the coupon-generation snapshot, which only has rows
// for bundles actually included in a coupon-generation run and would
// under-report Qty) — count its FULL bundle quantity, approved or not,
// since ERP has no approval concept. Once switched to Cut Report, count
// only its APPROVED bundles — an unapproved Cut Report bundle has no
// coupons generated against it yet, so it isn't real produced quantity.
async function fetchBundleQtyByWorkOrder(
  workOrders: string[],
  department: CouponDepartment,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (workOrders.length === 0) return map;

  const pool = await getPool("pitSystem");
  // Resolved once (not per batch): pre-migration-056 schemas have no
  // IsApproved column, and every active bundle counts as approved then —
  // same fallback as hasApprovedBundles in cut-report-bundle.service.ts.
  const hasApprovalColumn =
    department === "sewing" && !usesManualCouponCutDetails(department)
      ? Number(
          (
            await pool
              .request()
              .query(
                `SELECT COL_LENGTH('dbo.SewingCutReport', 'IsApproved') AS Len`,
              )
          ).recordset[0]?.Len,
        ) > 0
      : false;

  for (const batch of chunk(workOrders, IN_LIST_CHUNK_SIZE)) {
    if (usesManualCouponCutDetails(department)) {
      const req = pool.request();
      const inClause = buildInClause(req, "wo", batch);
      const result = await req.input("department", sql.NVarChar, department)
        .query(`
        SELECT
          WorkOrder,
          SUM(TRY_CONVERT(decimal(18, 2), BundleQty)) AS BundleQty
        FROM dbo.CutReport
        WHERE IsDeleted = 0
          AND Department = @department
          AND WorkOrder IN (${inClause})
        GROUP BY WorkOrder
      `);
      for (const row of result.recordset as {
        WorkOrder: string;
        BundleQty: number | null;
      }[]) {
        const qty = Number(row.BundleQty);
        if (Number.isFinite(qty)) map.set(row.WorkOrder, qty);
      }
      continue;
    }

    if (department === "sewing") {
      const approvedReq = pool.request();
      const approvedInClause = buildInClause(approvedReq, "wo", batch);
      const approvedResult = await approvedReq.query(`
        SELECT DISTINCT report.WorkOrder
        FROM dbo.SewingCutReport AS report
        INNER JOIN dbo.BundleGeneration AS generation
          ON generation.Id = report.BundleGenerationId
        WHERE report.IsDeleted = 0
          AND generation.IsDeleted = 0
          AND report.WorkOrder IN (${approvedInClause})
          ${hasApprovalColumn ? "AND report.IsApproved = 1" : ""}
      `);
      const approvedWorkOrders = new Set(
        (approvedResult.recordset as { WorkOrder: string }[]).map(
          (row) => row.WorkOrder,
        ),
      );

      // Once switched to Cut Report, only its approved bundles count toward
      // Qty — an unapproved bundle has no coupons generated against it (the
      // generation route rejects unapproved bundle ids), so it isn't yet
      // real produced/payable quantity.
      const cutReportReq = pool.request();
      const cutReportInClause = buildInClause(cutReportReq, "wo", batch);
      const cutReportResult = await cutReportReq.query(`
        SELECT WorkOrder, SUM(BundleQty) AS BundleQty
        FROM dbo.SewingCutReport
        WHERE IsDeleted = 0
          AND WorkOrder IN (${cutReportInClause})
          ${hasApprovalColumn ? "AND IsApproved = 1" : ""}
        GROUP BY WorkOrder
      `);
      for (const row of cutReportResult.recordset as {
        WorkOrder: string;
        BundleQty: number | null;
      }[]) {
        if (!approvedWorkOrders.has(row.WorkOrder)) continue;
        const qty = Number(row.BundleQty);
        if (Number.isFinite(qty)) map.set(row.WorkOrder, qty);
      }

      const indusPlusWorkOrders = batch.filter(
        (wo) => !approvedWorkOrders.has(wo),
      );
      if (indusPlusWorkOrders.length > 0) {
        const liveErpQty =
          await fetchLiveErpBundleQtyByWorkOrder(indusPlusWorkOrders);
        for (const [wo, qty] of liveErpQty) map.set(wo, qty);
      }
      continue;
    }

    // The snapshot is append-only — every coupon generation inserts a fresh
    // row per bundle and older ones aren't always soft-deleted — so sum
    // only the latest row per (work order, bundle), same as
    // cutDetailSnapshotByFilter's RowId = 1.
    const req = pool.request();
    const inClause = buildInClause(req, "wo", batch);
    const rows = await fetchIndusPlusBundleQtyByWorkOrder(
      req,
      inClause,
      department,
    );
    for (const row of rows) {
      const qty = Number(row.BundleQty);
      if (Number.isFinite(qty)) map.set(row.WorkOrder, qty);
    }
  }
  return map;
}

// Enriches coupons with qty/rate/incentive (enrichCouponRows) and zeroes the
// money of dummy (tracing) employees: a dummy card records the same coupon
// trail as a real employee, but can never affect earnings or incentive
// amounts in any standard report. The single pricing path for every coupon
// this builder values, so all figures agree.
async function priceCoupons<
  T extends {
    WorkOrder: string;
    BundleNo: string;
    OpNo: string;
    EmployeeCode: string;
  },
>(rows: T[], department: CouponDepartment) {
  const raw = await enrichCouponRows(rows, department);
  const dummyEmployees = await findDummyEmployeesByCodes([
    ...new Set(raw.map((row) => row.EmployeeCode).filter(Boolean)),
  ]);
  const priced = raw.map((row) =>
    dummyEmployees.has(row.EmployeeCode)
      ? { ...row, Rate: 0, Incentive: 0, Value: 0 }
      : row,
  );
  return { priced, dummyEmployees };
}

// A priced coupon's money fields, as priceCoupons returns them.
interface PricedCoupon {
  CouponCode: string;
  WorkOrder: string;
  Qty: unknown;
  Rate: unknown;
  Incentive: unknown;
}

interface WorkOrderPayments {
  paidClaim: number;
  paidOpInc: number;
  pendingClaim: number;
  pendingOpInc: number;
}

async function fetchWorkOrderPayments(
  workOrders: string[],
  department: CouponDepartment,
  alreadyPriced: PricedCoupon[],
): Promise<Map<string, WorkOrderPayments>> {
  const result = new Map<string, WorkOrderPayments>();
  if (workOrders.length === 0) return result;
  const entry = (wo: string) => {
    let e = result.get(wo);
    if (!e) {
      e = { paidClaim: 0, paidOpInc: 0, pendingClaim: 0, pendingOpInc: 0 };
      result.set(wo, e);
    }
    return e;
  };

  const pool = await getPool("pitSystem");
  const batches = chunk(workOrders, IN_LIST_CHUNK_SIZE);

  const fetchPaid = async () => {
    for (const batch of batches) {
      const req = pool.request().input("department", sql.NVarChar, department);
      const inClause = buildInClause(req, "wo", batch);
      const paid = await req.query(`
        SELECT r.WorkOrder,
          SUM(r.Qty * ISNULL(r.Rate, 0)) AS Claim,
          SUM(r.Qty * r.Incentive) AS OpInc
        FROM dbo.EmployeeWageRows AS r
        INNER JOIN dbo.EmployeeWages AS w ON w.WageId = r.WageId
        WHERE w.Department = @department AND r.WorkOrder IN (${inClause})
        GROUP BY r.WorkOrder
      `);
      for (const row of paid.recordset as {
        WorkOrder: string;
        Claim: number | null;
        OpInc: number | null;
      }[]) {
        const e = entry(row.WorkOrder);
        e.paidClaim += Number(row.Claim) || 0;
        e.paidOpInc += Number(row.OpInc) || 0;
      }
    }
  };

  const fetchPending = async () => {
    const unpaid: RawCouponRow[] = [];
    for (const batch of batches) {
      const req = pool.request().input("department", sql.NVarChar, department);
      const inClause = buildInClause(req, "wo", batch);
      const res = await req.query(`
        SELECT CouponCode, WorkOrder, BundleNo, OpNo, EmployeeCode, ScannedAt
        FROM dbo.QrCode_Coupon
        WHERE IsScanned = 1 AND IsDeleted = 0 AND WageId IS NULL
          AND Department = @department AND WorkOrder IN (${inClause})
      `);
      unpaid.push(...(res.recordset as RawCouponRow[]));
    }
    if (unpaid.length === 0) return;

    const known = new Map(alreadyPriced.map((row) => [row.CouponCode, row]));
    const toPrice = unpaid.filter((row) => !known.has(row.CouponCode));
    const newlyPriced =
      toPrice.length > 0
        ? (await priceCoupons(toPrice, department)).priced
        : [];
    const pending: PricedCoupon[] = [
      ...unpaid.flatMap((row) => known.get(row.CouponCode) ?? []),
      ...newlyPriced,
    ];
    for (const row of pending) {
      // Unpriced coupons (no qty or rate found) carry no money — same rule
      // as Value = null in the rest of the report.
      if (row.Qty == null || row.Rate == null) continue;
      const qty = Number(row.Qty) || 0;
      const e = entry(row.WorkOrder);
      e.pendingClaim += qty * (Number(row.Rate) || 0);
      e.pendingOpInc += qty * (Number(row.Incentive) || 0);
    }
  };

  await Promise.all([fetchPaid(), fetchPending()]);
  return result;
}

// Every distinct Operation Code belonging to the given section, from the
// (global, catalog-level) style bulletin — same source operation mode
// resolves a single code against. A section can span many operation codes,
// so this is a set rather than a single boundValue.
async function fetchOperationCodesForSection(
  section: string,
  department: CouponDepartment,
): Promise<string[]> {
  const pitPool = await getPool("pitSystem");
  const result = await pitPool
    .request()
    .input("section", sql.NVarChar, section)
    .input("department", sql.NVarChar, department).query(`
      SELECT DISTINCT [Operation Code] AS Operation_Code
      FROM ${STYLE_BULLETIN_SNAPSHOT_TABLE}
      WHERE Section = @section AND Department = @department AND IsDeleted = 0
    `);
  return result.recordset.map((r) => String(r.Operation_Code));
}

async function resolveSubject(
  mode: ReportSearchMode,
  value: string,
  department: CouponDepartment,
): Promise<
  | { ok: true; subject: ReportSubject; boundValue: string; opCodes?: string[] }
  | { ok: false; status: number; error: string }
> {
  if (mode === "section") {
    const opCodes = await fetchOperationCodesForSection(value, department);
    if (opCodes.length === 0) {
      return { ok: false, status: 404, error: "Section not found." };
    }
    return {
      ok: true,
      subject: {
        mode: "section",
        section: value,
        operationsCount: opCodes.length,
      },
      boundValue: value,
      opCodes,
    };
  }

  if (mode === "employee") {
    const dummy = await findDummyEmployee(value);
    if (dummy) {
      return {
        ok: true,
        subject: {
          mode: "employee",
          employee: {
            EmployeeID: dummy.employeeCode,
            FirstName: dummy.employeeName,
            ParentDepartment: dummy.department,
            DepartmentName: dummy.department,
            DesignationName: "Tracing employee",
          },
        },
        boundValue: dummy.employeeCode,
      };
    }
    const employeeIdNum = parseInt(value, 10);
    if (isNaN(employeeIdNum)) {
      return { ok: false, status: 400, error: "Invalid employee code format." };
    }
    const hrmsPool = await getPool("hrms");
    const workerResult = await hrmsPool
      .request()
      .input("code", sql.Int, employeeIdNum).query(`
        SELECT TOP 1 EmployeeID, FirstName, DesignationName, ParentDepartment, DepartmentName
        FROM ${WORKERS_VIEW}
        WHERE EmployeeID = @code
      `);
    if (workerResult.recordset.length === 0) {
      return { ok: false, status: 404, error: "Employee not found." };
    }
    return {
      ok: true,
      subject: { mode: "employee", employee: workerResult.recordset[0] },
      boundValue: String(employeeIdNum),
    };
  }

  if (mode === "workOrder") {
    const pitPool = await getPool("pitSystem");
    const woResult = await pitPool
      .request()
      .input("wo", sql.NVarChar, value)
      .input("department", sql.NVarChar, department).query(`
        SELECT TOP 1
          [Work Order #] AS Work_Order,
          [Customer Name] AS Customer_Name,
          [Sale Order No] AS Sale_Order_No,
          [Order Qty After % Add] AS Order_Qty
        FROM ${CUT_DETAIL_SNAPSHOT_TABLE}
        WHERE [Work Order #] = @wo AND Department = @department AND IsDeleted = 0
        ORDER BY InsertedAt DESC
      `);
    if (woResult.recordset.length === 0) {
      return { ok: false, status: 404, error: "Work order not found." };
    }
    const row = woResult.recordset[0];
    return {
      ok: true,
      subject: {
        mode: "workOrder",
        workOrder: String(row.Work_Order),
        customerName: row.Customer_Name ?? null,
        saleOrderNo: row.Sale_Order_No ?? null,
        orderQty: row.Order_Qty != null ? Number(row.Order_Qty) : null,
      },
      boundValue: value,
    };
  }

  // mode === "operation" — read from the pitSystem snapshot (see
  // STYLE_BULLETIN_SNAPSHOT_TABLE in db.ts). Department/SkillLevel come from
  // indusPlus's S_OperationsCatalog, which isn't carried into the snapshot,
  // so they're null here — same as an unmatched LEFT JOIN would have been.
  const pitPool = await getPool("pitSystem");
  const opResult = await pitPool
    .request()
    .input("code", sql.NVarChar, value)
    .input("department", sql.NVarChar, department).query(`
      SELECT TOP 1 [Operation Code] AS Operation_Code, [Operation Name] AS Operation_Name,
             CAST(NULL AS NVARCHAR(50)) AS Department, CAST(NULL AS NVARCHAR(50)) AS SkillLevel
      FROM ${STYLE_BULLETIN_SNAPSHOT_TABLE}
      WHERE [Operation Code] = @code AND Department = @department AND IsDeleted = 0
      ORDER BY InsertedAt DESC
    `);
  if (opResult.recordset.length === 0) {
    return { ok: false, status: 404, error: "Operation not found." };
  }
  const row = opResult.recordset[0];
  return {
    ok: true,
    subject: {
      mode: "operation",
      operationCode: String(row.Operation_Code),
      operationName: row.Operation_Name ?? null,
      department: row.Department ?? null,
      skillLevel: row.SkillLevel ?? null,
    },
    boundValue: value,
  };
}

export async function buildReportSummary(
  mode: ReportSearchMode,
  rawValue: string,
  from: string,
  to: string,
  options: { all?: boolean; department?: CouponDepartment } = {},
): Promise<BuildReportSummaryResult> {
  // "All <mode>" reuses that mode's column/query shape but drops the
  // equality filter — every other dimension (aggregation, breakdowns,
  // coupon trail) is identical to a single-value search in that mode.
  const isAll = options.all === true;
  const value = rawValue.trim();
  if (!isAll && !value) {
    return { ok: false, status: 400, error: "A search value is required." };
  }

  let subject: ReportSubject;
  let boundValue = value;
  let opCodes: string[] | undefined;
  if (isAll) {
    subject =
      mode === "employee"
        ? { mode: "employee", all: true }
        : mode === "workOrder"
          ? { mode: "workOrder", all: true }
          : mode === "operation"
            ? { mode: "operation", all: true }
            : { mode: "section", all: true };
  } else {
    const subjectResult = await resolveSubject(
      mode,
      value,
      options.department ?? "sewing",
    );
    if (!subjectResult.ok) return subjectResult;
    subject = subjectResult.subject;
    boundValue = subjectResult.boundValue;
    opCodes = subjectResult.opCodes;
  }

  const pitPool = await getPool("pitSystem");
  const department = options.department ?? "sewing";
  const column = COLUMN_BY_MODE[mode];

  // Section scopes on a set of operation codes rather than one value — same
  // column (OpNo), IN (...) instead of "= @value". Chunked the same way the
  // rest of the codebase chunks IN-lists against SQL Server's parameter cap.
  const buildInClause = (req: sql.Request, codes: string[]) =>
    codes
      .map((code, i) => {
        req.input(`op${i}`, sql.NVarChar, code);
        return `@op${i}`;
      })
      .join(", ");

  const couponConditions = [
    "IsScanned = 1",
    "IsDeleted = 0",
    "Department = @department",
  ];
  const couponRequest = pitPool.request();
  couponRequest.input("department", sql.NVarChar, department);
  if (mode === "section" && !isAll) {
    const codes = (opCodes ?? []).slice(0, IN_LIST_CHUNK_SIZE);
    couponConditions.push(
      `${column} IN (${buildInClause(couponRequest, codes)})`,
    );
  } else if (isAll) {
    couponConditions.push(`${column} IS NOT NULL`);
  } else {
    couponRequest.input("value", sql.NVarChar, boundValue);
    couponConditions.push(`${column} = @value`);
  }
  if (from) {
    couponRequest.input("from", sql.Date, from);
    couponConditions.push("ScannedAt >= @from");
  }
  if (to) {
    couponRequest.input("to", sql.Date, to);
    // Exclusive upper bound one day out, so the `to` day itself is fully
    // included regardless of the time-of-day portion of ScannedAt.
    couponConditions.push("ScannedAt < DATEADD(day, 1, @to)");
  }

  const scanCountsRequest = pitPool.request();
  scanCountsRequest.input("department", sql.NVarChar, department);
  let scanCountsScope: string;
  if (mode === "section" && !isAll) {
    const codes = (opCodes ?? []).slice(0, IN_LIST_CHUNK_SIZE);
    scanCountsScope = `${column} IN (${buildInClause(scanCountsRequest, codes)})`;
  } else if (isAll) {
    scanCountsScope = `${column} IS NOT NULL`;
  } else {
    scanCountsRequest.input("value", sql.NVarChar, boundValue);
    scanCountsScope = `${column} = @value`;
  }

  const [couponResult, scanCountsResult] = await Promise.all([
    couponRequest.query(`
      SELECT CouponCode, WorkOrder, BundleNo, OpNo, EmployeeCode, ScannedAt, WageId
      FROM dbo.QrCode_Coupon
      WHERE ${couponConditions.join(" AND ")}
      ORDER BY ScannedAt DESC
    `),
    scanCountsRequest.query(`
      SELECT
        (
          SELECT COUNT(*) FROM dbo.QrCode_Coupon
          WHERE ${scanCountsScope} AND Department = @department AND IsScanned = 1 AND IsDeleted = 0 AND ScannedAt IS NOT NULL
            AND CAST(ScannedAt AS DATE) = CAST(GETDATE() AS DATE)
        ) AS TodayScans,
        (
          SELECT COUNT(*) FROM dbo.QrCode_Coupon
          WHERE ${scanCountsScope} AND Department = @department AND IsScanned = 1 AND IsDeleted = 0 AND ScannedAt IS NOT NULL
            AND ScannedAt >= DATEADD(month, DATEDIFF(month, 0, GETDATE()), 0)
        ) AS MonthScans
      `),
  ]);

  const rows = couponResult.recordset as RawCouponRow[];
  const { priced: enriched, dummyEmployees } = await priceCoupons(
    rows,
    department,
  );

  const distinctWorkOrders = [...new Set(enriched.map((row) => row.WorkOrder))];
  // The Work Order tab's header totals (Style Bulletin) and payment columns
  // (read from the wage ledger) are only shown in Work Order mode. Every
  // other mode — including wage creation (buildWageData) — skips these
  // lookups, so it runs exactly the queries it always did.
  const isWorkOrderMode = mode === "workOrder";
  const [bulletinTotalsByWo, bundleQtyByWo, paymentsByWo] = await Promise.all([
    isWorkOrderMode
      ? fetchStyleBulletinTotalsByWorkOrder(distinctWorkOrders, department)
      : new Map<string, StyleBulletinTotals>(),
    fetchBundleQtyByWorkOrder(distinctWorkOrders, department),
    isWorkOrderMode
      ? fetchWorkOrderPayments(distinctWorkOrders, department, enriched)
      : new Map<string, WorkOrderPayments>(),
  ]);

  // Employee display names for the breakdown + coupon trail — one batch
  // lookup for every distinct EmployeeCode seen, rather than one per row.
  const employeeCodes = [
    ...new Set(enriched.map((r) => r.EmployeeCode).filter(Boolean)),
  ];
  const employeeInfoByCode = new Map<
    string,
    { name: string; designation: string | null }
  >();
  if (employeeCodes.length > 0) {
    const hrmsPool = await getPool("hrms");
    const empRequest = hrmsPool.request();
    const placeholders = employeeCodes.map((code, i) => {
      empRequest.input(`emp${i}`, sql.NVarChar, code);
      return `@emp${i}`;
    });
    const empResult = await empRequest.query(`
      SELECT EmployeeID, FirstName, DesignationName
      FROM ${WORKERS_VIEW}
      WHERE CAST(EmployeeID AS NVARCHAR(20)) IN (${placeholders.join(", ")})
    `);
    for (const row of empResult.recordset) {
      employeeInfoByCode.set(String(row.EmployeeID), {
        name: row.FirstName?.trim() || `#${row.EmployeeID}`,
        designation: row.DesignationName ?? null,
      });
    }
  }
  for (const dummy of dummyEmployees.values()) {
    employeeInfoByCode.set(dummy.employeeCode, {
      name: dummy.employeeName,
      designation: "Tracing employee",
    });
  }

  const totalAmount = enriched.reduce((sum, row) => sum + (row.Value ?? 0), 0);
  const totalSam = enriched.reduce((sum, row) => {
    const qty = Number(row.Qty) || 0;
    const smv = Number(row.Smv) || 0;
    return sum + qty * smv;
  }, 0);
  const totalWorkOrders = new Set(enriched.map((row) => row.WorkOrder)).size;
  const totalEmployees = new Set(enriched.map((row) => row.EmployeeCode)).size;

  const latest = enriched.length > 0 ? enriched[0] : null;

  const opMap = new Map<string, OperationReportItem>();
  const woMap = new Map<
    string,
    WorkOrderReportItem & {
      operations: Set<string>;
    }
  >();
  const empMap = new Map<
    string,
    EmployeeBreakdownItem & {
      operationCodes: Set<string>;
      workOrderCodes: Set<string>;
    }
  >();
  const sectionCounts = new Map<string, number>();
  const sectionMap = new Map<
    string,
    SectionReportItem & { operations: Set<string> }
  >();
  const bundleMap = new Map<
    string,
    BundleReportItem & { operations: Set<string> }
  >();

  const couponItems: CouponReportItem[] = enriched.map((row) => {
    const qty = row.Qty != null ? Number(row.Qty) : null;
    const rate = row.Rate != null ? Number(row.Rate) : null;
    const incentive = Number(row.Incentive) || 0;
    const smv = row.Smv != null ? Number(row.Smv) : null;
    const val = row.Value != null ? Number(row.Value) : null;
    const opCode = row.OprCode || row.OpNo || "UNKNOWN";
    const opName =
      row.OperationName != null ? String(row.OperationName) : opCode;
    const section =
      row.SectionName != null ? String(row.SectionName) : "General";
    const empInfo = employeeInfoByCode.get(row.EmployeeCode);
    const empName = empInfo?.name ?? row.EmployeeCode ?? null;

    const wageId = row.WageId ? Number(row.WageId) : null;
    const isWageCalc = wageId != null;

    if (section && section !== "General") {
      sectionCounts.set(section, (sectionCounts.get(section) || 0) + 1);
    }

    const producedQty = qty ?? 0;

    const existingOp = opMap.get(opCode);
    if (!existingOp) {
      opMap.set(opCode, {
        operationCode: opCode,
        operationName: opName,
        section,
        rate,
        incentive,
        smv,
        couponCount: 1,
        totalQty: rate === 0 && incentive === 0 ? 0 : producedQty,
        totalSam: (qty || 0) * (smv || 0),
        totalAmount: val || 0,
      });
    } else {
      existingOp.couponCount += 1;
      if (rate !== 0 || incentive !== 0) existingOp.totalQty += qty || 0;
      existingOp.totalSam += (qty || 0) * (smv || 0);
      existingOp.totalAmount += val || 0;
      if (!existingOp.rate && rate) existingOp.rate = rate;
      if (!existingOp.incentive && incentive) existingOp.incentive = incentive;
      if (!existingOp.smv && smv) existingOp.smv = smv;
    }

    // Aggregate Work Order
    const existingWo = woMap.get(row.WorkOrder);
    if (!existingWo) {
      woMap.set(row.WorkOrder, {
        workOrder: row.WorkOrder,
        couponCount: 1,
        totalQty: producedQty,
        bundleQty: null, // resolved from bundleQtyByWo in the final projection below
        // Header totals and payment columns below are resolved in the final
        // projection (bulletinTotalsByWo / paymentsByWo).
        orderQty: null,
        totalSam: (qty || 0) * (smv || 0),
        totalAmount: val || 0,
        operationsCount: 0,
        pieceRate: null,
        plan: null,
        incentive: null,
        samPerPiece: null,
        previousPaid: 0,
        currentClaim: 0,
        totalClaim: 0,
        opInc: 0,
        total: 0,
        balance: null,
        qtyProduced: null,
        minutesProduced: null,
        operations: new Set([opCode]),
      });
    } else {
      existingWo.couponCount += 1;
      existingWo.totalQty += producedQty;
      existingWo.totalSam += (qty || 0) * (smv || 0);
      existingWo.totalAmount += val || 0;
      existingWo.operations.add(opCode);
    }

    // Aggregate Section (per work order — the same section name can appear
    // on multiple work orders, so key on both together, same reasoning as
    // Bundle below rather than assuming Section is globally unique)
    const sectionKey = `${row.WorkOrder}::${section}`;
    const existingSection = sectionMap.get(sectionKey);
    if (!existingSection) {
      sectionMap.set(sectionKey, {
        section,
        workOrder: row.WorkOrder,
        couponCount: 1,
        totalQty: producedQty,
        totalSam: (qty || 0) * (smv || 0),
        totalAmount: val || 0,
        operationsCount: 0,
        operations: new Set([opCode]),
      });
    } else {
      existingSection.couponCount += 1;
      existingSection.totalQty += producedQty;
      existingSection.totalSam += (qty || 0) * (smv || 0);
      existingSection.totalAmount += val || 0;
      existingSection.operations.add(opCode);
    }

    // Aggregate Bundle (bundle numbers repeat across work orders, so key on
    // both together rather than assuming BundleNo is globally unique)
    const bundleKey = `${row.WorkOrder}::${row.BundleNo}`;
    const existingBundle = bundleMap.get(bundleKey);
    if (!existingBundle) {
      bundleMap.set(bundleKey, {
        bundleNo: row.BundleNo,
        cutNo: row.CutNo != null ? String(row.CutNo) : null,
        workOrder: row.WorkOrder,
        couponCount: 1,
        totalQty: producedQty,
        totalSam: (qty || 0) * (smv || 0),
        totalAmount: val || 0,
        operations: new Set([opCode]),
      });
    } else {
      existingBundle.couponCount += 1;
      existingBundle.totalQty += producedQty;
      existingBundle.totalSam += (qty || 0) * (smv || 0);
      existingBundle.totalAmount += val || 0;
      existingBundle.operations.add(opCode);
    }

    // Aggregate Employee
    const existingEmp = empMap.get(row.EmployeeCode);
    if (!existingEmp) {
      empMap.set(row.EmployeeCode, {
        employeeCode: row.EmployeeCode,
        employeeName: empName ?? row.EmployeeCode,
        designation: empInfo?.designation ?? null,
        couponCount: 1,
        totalQty: producedQty,
        totalSam: (qty || 0) * (smv || 0),
        totalAmount: val || 0,
        operationsCount: 0,
        workOrdersCount: 0,
        operationCodes: new Set([opCode]),
        workOrderCodes: new Set([row.WorkOrder]),
      });
    } else {
      existingEmp.couponCount += 1;
      existingEmp.totalQty += producedQty;
      existingEmp.totalSam += (qty || 0) * (smv || 0);
      existingEmp.totalAmount += val || 0;
      existingEmp.operationCodes.add(opCode);
      existingEmp.workOrderCodes.add(row.WorkOrder);
    }

    return {
      couponCode: row.CouponCode,
      workOrder: row.WorkOrder,
      bundleNo: row.BundleNo,
      cutNo: row.CutNo != null ? String(row.CutNo) : null,
      qty,
      size: row.SizeCode != null ? String(row.SizeCode) : null,
      inseam: row.Inseam != null ? String(row.Inseam) : null,
      section,
      operationCode: opCode,
      operationName: opName,
      smv,
      rate,
      incentive,
      value: val,
      scannedAt: row.ScannedAt,
      employeeCode: row.EmployeeCode ?? null,
      employeeName: empName,
      isWageCalculated: isWageCalc,
      wageId,
    };
  });

  let primarySection: string | null = null;
  let maxSectionCount = 0;
  for (const [sec, count] of sectionCounts.entries()) {
    if (count > maxSectionCount) {
      maxSectionCount = count;
      primarySection = sec;
    }
  }

  const operations = Array.from(opMap.values())
    .map((op) => ({ ...op, totalQty: Math.round(op.totalQty) }))
    .sort((a, b) => b.totalAmount - a.totalAmount);
  const workOrders = Array.from(woMap.values())
    .map((w) => {
      const bundleQty = bundleQtyByWo.get(w.workOrder) ?? null;
      // Style Bulletin header figures; null (shown as "—") when missing.
      const bulletin = bulletinTotalsByWo.get(w.workOrder);
      const orderQty = bulletin?.orderQty ?? null;
      const pieceRate = bulletin?.totalRate ?? null;
      const incentive = bulletin?.totalIncentive ?? null;
      const samPerPiece = bulletin?.totalSam ?? null;
      const plan =
        pieceRate != null && incentive != null && orderQty != null
          ? (pieceRate + incentive) * orderQty
          : null;
      // Paid = wage ledger; Current = scanned but not yet in any wage.
      const pay = paymentsByWo.get(w.workOrder);
      const previousPaid = pay?.paidClaim ?? 0;
      const currentClaim = pay?.pendingClaim ?? 0;
      const opInc = (pay?.paidOpInc ?? 0) + (pay?.pendingOpInc ?? 0);
      const payment = deriveWorkOrderPayment({
        pieceRate,
        samPerPiece,
        plan,
        previousPaid,
        currentClaim,
        opInc,
      });
      return {
        workOrder: w.workOrder,
        couponCount: w.couponCount,
        totalQty: Math.round(w.totalQty),
        bundleQty,
        orderQty,
        totalSam: w.totalSam,
        totalAmount: w.totalAmount,
        operationsCount: w.operations.size,
        pieceRate,
        incentive,
        plan,
        samPerPiece,
        previousPaid,
        currentClaim,
        opInc,
        ...payment,
      };
    })
    .sort((a, b) => b.totalAmount - a.totalAmount);
  const sections = Array.from(sectionMap.values())
    .map((s) => ({
      section: s.section,
      workOrder: s.workOrder,
      couponCount: s.couponCount,
      totalQty: Math.round(s.totalQty),
      totalSam: s.totalSam,
      totalAmount: s.totalAmount,
      operationsCount: s.operations.size,
    }))
    .sort((a, b) => {
      if (a.workOrder !== b.workOrder)
        return a.workOrder.localeCompare(b.workOrder);
      return compareSectionOrder(a.section, b.section);
    });
  const bundles = Array.from(bundleMap.values())
    .map((b) => ({
      bundleNo: b.bundleNo,
      cutNo: b.cutNo,
      workOrder: b.workOrder,
      couponCount: b.couponCount,
      totalQty: Math.round(b.totalQty),
      totalSam: b.totalSam,
      totalAmount: b.totalAmount,
    }))
    .sort((a, b) => {
      if (a.workOrder !== b.workOrder)
        return a.workOrder.localeCompare(b.workOrder);
      return a.bundleNo.localeCompare(b.bundleNo);
    });
  const employees = Array.from(empMap.values())
    .map((e) => ({
      employeeCode: e.employeeCode,
      employeeName: e.employeeName,
      designation: e.designation,
      couponCount: e.couponCount,
      totalQty: Math.round(e.totalQty),
      totalSam: e.totalSam,
      totalAmount: e.totalAmount,
      operationsCount: e.operationCodes.size,
      workOrdersCount: e.workOrderCodes.size,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  const totalQty = Math.round(
    enriched.reduce((sum, row) => sum + (Number(row.Qty) || 0), 0),
  );
  const avgRatePerPiece = totalQty > 0 ? totalAmount / totalQty : 0;

  const scanCounts = scanCountsResult.recordset[0] || {};
  const todayScans = Number(scanCounts.TodayScans) || 0;
  const monthScans = Number(scanCounts.MonthScans) || 0;
  const latestEmpInfo = latest
    ? employeeInfoByCode.get(latest.EmployeeCode)
    : undefined;

  const uncalculatedCouponsCount = couponItems.filter(
    (c) => !c.isWageCalculated,
  ).length;
  const allWagesCalculated =
    couponItems.length > 0 && uncalculatedCouponsCount === 0;

  const summary: ReportSummary = {
    subject,
    todayScans,
    monthScans,
    primarySection,

    totalCoupons: enriched.length,
    lastScannedCoupon: latest?.CouponCode ?? null,
    lastScannedAt: latest?.ScannedAt ?? null,

    allWagesCalculated,
    uncalculatedCouponsCount,

    totalWorkOrders,
    totalEmployees,
    totalOperations: operations.length,

    recentWorkOrder: latest?.WorkOrder ?? null,
    recentCutNo: latest?.CutNo != null ? String(latest.CutNo) : null,
    recentBundleNo: latest?.BundleNo != null ? String(latest.BundleNo) : null,
    recentOperationName:
      latest?.OperationName != null ? String(latest.OperationName) : null,
    recentOperationCode: latest?.OprCode ?? latest?.OpNo ?? null,
    recentEmployeeCode: latest?.EmployeeCode ?? null,
    recentEmployeeName: latestEmpInfo?.name ?? latest?.EmployeeCode ?? null,

    totalAmount,
    totalQty,
    totalSam,
    avgRatePerPiece,

    operations,
    workOrders,
    employees,
    coupons: couponItems,
    sections,
    bundles,
  };

  return { ok: true, data: summary };
}
