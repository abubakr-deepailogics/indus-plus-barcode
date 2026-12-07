import {
  getPool,
  sql,
  CUT_DETAIL_VIEW,
  styleBulletinByFilter,
} from "@/lib/db";

// Server-only. A work order's header totals exactly as the Style Bulletin
// page shows them (see app/industrial-engineering/style-bulletin/page.tsx +
// GET /api/open-order) — independent of coupons generated/scanned:
//   - totalSam / totalRate / totalIncentive: sum over EVERY operation row of
//     the live indusPlus style bulletin for the work order + department.
//     Total SAM is the page's "Excl 0" figure (zero-rate ops add no SAM).
//   - orderQty: when the work order's source is Cut Planning (a sewing work
//     order with at least one active, approved Cut Report bundle), the sum
//     of those approved bundles' qty; otherwise (source Indus Plus) the ERP
//     cut detail's [Order Qty After % Add], falling back to the sum of its
//     [Bundle Qty] when that is empty.

export interface StyleBulletinTotals {
  orderQty: number | null;
  totalSam: number | null;
  totalRate: number | null;
  totalIncentive: number | null;
}

const IN_LIST_CHUNK_SIZE = 2000; // stays well under SQL Server's ~2100 parameter cap

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function bindInList(req: sql.Request, prefix: string, values: string[]): string {
  return values
    .map((v, i) => {
      req.input(`${prefix}${i}`, sql.NVarChar, v);
      return `@${prefix}${i}`;
    })
    .join(", ");
}

function finite(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function fetchBulletinSums(
  workOrders: string[],
  department: string,
): Promise<Map<string, { sam: number; rate: number; incentive: number }>> {
  const map = new Map<string, { sam: number; rate: number; incentive: number }>();
  const pool = await getPool("indusPlus");
  // Same department label the page sends (/api/open-order capitalizes it).
  const departmentLabel = `${department.charAt(0).toUpperCase()}${department.slice(1)}`;
  for (const batch of chunk(workOrders, IN_LIST_CHUNK_SIZE)) {
    const req = pool.request().input("department", sql.NVarChar, departmentLabel);
    const inClause = bindInList(req, "wo", batch);
    const result = await req.query(
      styleBulletinByFilter(`[Order No] IN (${inClause}) AND op.Department = @department`),
    );
    for (const row of result.recordset as {
      Order_No: string;
      Piece_Rate: number | null;
      Smv_Sam: number | null;
      Incentive: number | null;
    }[]) {
      const wo = String(row.Order_No);
      const acc = map.get(wo) ?? { sam: 0, rate: 0, incentive: 0 };
      const rate = finite(row.Piece_Rate) ?? 0;
      // "Excl 0" Total SAM — same rule as the page's SMV/SAM footer
      // (Piece_Rate ? Smv_Sam : 0): zero-rate operations add no SAM.
      if (rate !== 0) acc.sam += finite(row.Smv_Sam) ?? 0;
      acc.rate += rate;
      acc.incentive += finite(row.Incentive) ?? 0;
      map.set(wo, acc);
    }
  }
  return map;
}

// Sum of the active, APPROVED generated (Cut Report) bundles per sewing work
// order — the same rows GET /api/open-order serves with approved_only=1, so
// a work order counts as Cut Planning-sourced only once it has an approved
// bundle (otherwise it falls back to indusPlus). Tolerates pre-migration
// schemas like the route: without the soft-delete columns every bundle is
// active, without IsApproved (migration 056) every bundle is approved.
async function fetchApprovedBundleQty(
  workOrders: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const pool = await getPool("pitSystem");
  const schema = (
    await pool.request().query(`
      SELECT
        CASE WHEN COL_LENGTH('dbo.SewingCutReport', 'IsDeleted') IS NULL THEN 0 ELSE 1 END AS HasReportSoftDelete,
        CASE WHEN COL_LENGTH('dbo.BundleGeneration', 'IsDeleted') IS NULL THEN 0 ELSE 1 END AS HasGenerationSoftDelete,
        CASE WHEN COL_LENGTH('dbo.SewingCutReport', 'IsApproved') IS NULL THEN 0 ELSE 1 END AS HasReportApproval
    `)
  ).recordset[0] as
    | { HasReportSoftDelete?: number; HasGenerationSoftDelete?: number; HasReportApproval?: number }
    | undefined;
  const activeWhere = [
    Number(schema?.HasReportSoftDelete) === 1 ? "AND report.IsDeleted = 0" : "",
    Number(schema?.HasGenerationSoftDelete) === 1 ? "AND generation.IsDeleted = 0" : "",
    Number(schema?.HasReportApproval) === 1 ? "AND report.IsApproved = 1" : "",
  ].join(" ");

  for (const batch of chunk(workOrders, IN_LIST_CHUNK_SIZE)) {
    const req = pool.request();
    const inClause = bindInList(req, "wo", batch);
    const result = await req.query(`
      SELECT report.WorkOrder, SUM(TRY_CONVERT(decimal(18, 3), report.BundleQty)) AS Qty
      FROM dbo.SewingCutReport AS report
      INNER JOIN dbo.BundleGeneration AS generation
        ON generation.Id = report.BundleGenerationId
      WHERE report.WorkOrder IN (${inClause}) ${activeWhere}
      GROUP BY report.WorkOrder
    `);
    for (const row of result.recordset as { WorkOrder: string; Qty: number | null }[]) {
      const qty = finite(row.Qty);
      if (qty != null) map.set(String(row.WorkOrder), qty);
    }
  }
  return map;
}

async function fetchErpOrderQty(workOrders: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const pool = await getPool("indusPlus");
  for (const batch of chunk(workOrders, IN_LIST_CHUNK_SIZE)) {
    const req = pool.request();
    const inClause = bindInList(req, "wo", batch);
    // [Order Qty After % Add] is a per-order constant repeated on every row,
    // so MAX() equals the page's "first row" value.
    const result = await req.query(`
      SELECT [Work Order #] AS WorkOrder,
        MAX(TRY_CONVERT(decimal(18, 3), [Order Qty After % Add])) AS OrderQty,
        SUM(TRY_CONVERT(decimal(18, 3), [Bundle Qty])) AS BundleQty
      FROM ${CUT_DETAIL_VIEW}
      WHERE [Work Order #] IN (${inClause})
      GROUP BY [Work Order #]
    `);
    for (const row of result.recordset as {
      WorkOrder: string;
      OrderQty: number | null;
      BundleQty: number | null;
    }[]) {
      const qty = finite(row.OrderQty) ?? finite(row.BundleQty);
      if (qty != null) map.set(String(row.WorkOrder), qty);
    }
  }
  return map;
}

export async function fetchStyleBulletinTotalsByWorkOrder(
  workOrders: string[],
  department: string,
): Promise<Map<string, StyleBulletinTotals>> {
  const result = new Map<string, StyleBulletinTotals>();
  const unique = [...new Set(workOrders.filter(Boolean))];
  if (unique.length === 0) return result;

  const [bulletin, generatedQty] = await Promise.all([
    fetchBulletinSums(unique, department),
    department === "sewing"
      ? fetchApprovedBundleQty(unique)
      : Promise.resolve(new Map<string, number>()),
  ]);
  const needErp = unique.filter((wo) => !generatedQty.has(wo));
  const erpQty = needErp.length > 0 ? await fetchErpOrderQty(needErp) : new Map<string, number>();

  for (const wo of unique) {
    const sums = bulletin.get(wo);
    result.set(wo, {
      orderQty: generatedQty.get(wo) ?? erpQty.get(wo) ?? null,
      totalSam: sums?.sam ?? null,
      totalRate: sums?.rate ?? null,
      totalIncentive: sums?.incentive ?? null,
    });
  }
  return result;
}
