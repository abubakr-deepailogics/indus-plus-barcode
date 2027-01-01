import {
  sql,
  getPool,
  OPERATIONS_CATALOG_TABLE,
  STYLE_BULLETIN_TABLE,
  WORKERS_VIEW,
  STYLE_BULLETIN_SNAPSHOT_TABLE,
} from "@/lib/db";
import { buildCouponCode } from "./coupon-code";
import type { CouponCard } from "./coupon-pairing.service";
import type { CouponDepartment } from "@/lib/department-classification";
import { cutBoundSql, normalizeCutNo } from "@/lib/cut-number";
import { couponTenureConditions } from "@/lib/scan-date-range";

// Number of TVP round trips a registration run is split into — a divisor
// of the row count, not a fixed row-count-per-chunk. A TVP has no 2100-param
// cap to dodge (unlike the old VALUES-list insert), so the split here is
// purely to give onProgress something to report between chunks; 4 gives the
// UI a handful of progress ticks without turning a huge work order into
// hundreds of tiny round trips. Small runs still get at least 1 row/chunk.
const CHUNK_COUNT = 4;

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}

// Splits into ~CHUNK_COUNT roughly even pieces (last chunk absorbs the
// remainder) rather than fixed-size chunks — a work order's row count is
// unpredictable, so this keeps chunk count stable instead of chunk size.
function chunkEvenly<T>(items: T[], count: number): T[][] {
  if (items.length === 0) return [];
  const size = Math.max(1, Math.ceil(items.length / count));
  return chunk(items, size);
}

interface CouponRow {
  couponCode: string;
  bundleNo: string;
  opNo: string;
  section: string;
  cutNo: string;
}

// mssql's TVP support (sql.Table) has no @types/mssql declarations, so it's
// typed loosely here the same way pool.request(conf) is cast elsewhere in
// this file — see the requestTimeout cast below.
function buildCouponRowsTable(batch: CouponRow[]): sql.Table {
  const table = new sql.Table("dbo.CouponRowType") as unknown as {
    columns: {
      add: (name: string, type: unknown, opts?: { nullable?: boolean }) => void;
    };
    rows: { add: (...values: unknown[]) => void };
  };
  table.columns.add("CouponCode", sql.NVarChar(200));
  table.columns.add("BundleNo", sql.NVarChar(100));
  table.columns.add("OpNo", sql.NVarChar(50));
  table.columns.add("Section", sql.NVarChar(200), { nullable: true });
  table.columns.add("CutNo", sql.NVarChar(50), { nullable: true });
  for (const row of batch) {
    table.rows.add(
      row.couponCode,
      row.bundleNo,
      row.opNo,
      row.section || null,
      row.cutNo || null,
    );
  }
  return table as unknown as sql.Table;
}

interface InsertBatchResult {
  count: number;
  cutNoUpdatedCount: number;
  bundleNos: Set<string>;
  opNos: Set<string>;
}

// INSERT...SELECT WHERE NOT EXISTS against a TVP rowset for brand-new
// codes, plus an UPDATE restoring any matching code that's currently
// soft-deleted (IsDeleted=1) — CouponCode is the table's PK, so a
// previously-generated-then-deleted coupon can never be re-INSERTed; the
// only way to bring it back is to un-delete the existing row. A code that
// still exists and is NOT deleted (i.e. already active) is not duplicated.
// Its CutNo may be synchronized when it is still unscanned and unpaid, so a
// corrected cut label is reflected by scanning without rewriting history.
// One round trip per chunk regardless of chunk size. requestTimeout raised
// above the driver's 15s default — @types/mssql doesn't declare
// pool.request(conf), hence the cast (see pdf/route.ts).
// OUTPUT on insert/restore reports back exactly which BundleNo/OpNo pairs
// were actually made available this call (newly inserted + restored from a
// soft delete) — codes that were already active produce no output row. The
// caller uses this both to report "N newly generated, M already existed"
// and to scope the style-bulletin/cut-detail snapshot to only the
// bundles/operations that genuinely got new coupons this run, rather than
// the whole selection (which would re-snapshot bundles/operations that were
// already generated in an earlier run and haven't changed) — see
// coupons/route.ts.
async function insertCouponBatch(
  pool: sql.ConnectionPool,
  workOrder: string,
  department: CouponDepartment,
  batch: CouponRow[],
  insertedBy: string,
  generationId: string,
): Promise<InsertBatchResult> {
  const request = (
    pool.request as (conf?: { requestTimeout: number }) => sql.Request
  )({
    requestTimeout: 60_000,
  });
  const result = await request
    .input("workOrder", sql.NVarChar, workOrder)
    .input("department", sql.NVarChar, department)
    .input("insertedBy", sql.NVarChar, insertedBy)
    .input("generationId", sql.UniqueIdentifier, generationId)
    .input("CouponRows", buildCouponRowsTable(batch)).query(`
      -- OUTPUT ... INTO: a bare OUTPUT fails on a table with an audit trigger.
      -- The three SELECTs at the end keep the recordset order callers read:
      -- [0] inserted, [1] restored, [2] Cut No. updated.
      DECLARE @inserted TABLE (BundleNo NVARCHAR(100), OpNo NVARCHAR(50));
      DECLARE @restored TABLE (BundleNo NVARCHAR(100), OpNo NVARCHAR(50));
      DECLARE @cutNoUpdated TABLE (BundleNo NVARCHAR(100), OpNo NVARCHAR(50));

      INSERT INTO dbo.QrCode_Coupon (CouponCode, WorkOrder, BundleNo, OpNo, Section, CutNo, Department, InsertedBy, Id)
      OUTPUT inserted.BundleNo, inserted.OpNo INTO @inserted (BundleNo, OpNo)
      SELECT src.CouponCode, @workOrder, src.BundleNo, src.OpNo, src.Section, src.CutNo, @department, @insertedBy, @generationId
      FROM @CouponRows src
      WHERE NOT EXISTS (
        -- CouponCode is the physical primary key, but the production
        -- identity is department + work order + bundle + operation. This
        -- also recognizes a historical non-Sewing code that pre-dates the
        -- department suffix and prevents a second logical coupon from being
        -- inserted for the same work item.
        SELECT 1
        FROM dbo.QrCode_Coupon existing
        WHERE existing.Department = @department
          AND existing.WorkOrder = @workOrder
          AND existing.BundleNo = src.BundleNo
          AND existing.OpNo = src.OpNo
      );

      UPDATE c
      SET c.IsDeleted = 0,
          c.DeletedAt = NULL,
          c.DeletedBy = NULL,
          c.Section = src.Section,
          c.CutNo = src.CutNo,
          c.Department = @department,
          c.InsertedBy = @insertedBy,
          c.Id = @generationId,
          c.IsScanned = 0,
          c.EmployeeCode = NULL,
          c.ScanBy = NULL,
          c.ScannedAt = NULL,
          c.SystemScannedAt = NULL
      OUTPUT inserted.BundleNo, inserted.OpNo INTO @restored (BundleNo, OpNo)
      FROM dbo.QrCode_Coupon c
      INNER JOIN @CouponRows src
        ON src.BundleNo = c.BundleNo AND src.OpNo = c.OpNo
      WHERE c.WorkOrder = @workOrder
        AND c.Department = @department
        AND c.IsDeleted = 1;

      UPDATE c
      SET c.CutNo = src.CutNo
      OUTPUT inserted.BundleNo, inserted.OpNo INTO @cutNoUpdated (BundleNo, OpNo)
      FROM dbo.QrCode_Coupon c
      INNER JOIN @CouponRows src
        ON src.BundleNo = c.BundleNo AND src.OpNo = c.OpNo
      WHERE c.WorkOrder = @workOrder
        AND c.Department = @department
        AND c.IsDeleted = 0
        AND c.IsScanned = 0
        AND c.WageId IS NULL
        AND ISNULL(c.CutNo, '') <> ISNULL(src.CutNo, '');

      SELECT BundleNo, OpNo FROM @inserted;
      SELECT BundleNo, OpNo FROM @restored;
      SELECT BundleNo, OpNo FROM @cutNoUpdated;
    `);
  const recordsets = result.recordsets as unknown as {
    BundleNo: string;
    OpNo: string;
  }[][];
  const insertedRows = recordsets[0] ?? [];
  const restoredRows = recordsets[1] ?? [];
  const cutNoUpdatedRows = recordsets[2] ?? [];
  const bundleNos = new Set<string>();
  const opNos = new Set<string>();
  for (const row of [...insertedRows, ...restoredRows]) {
    bundleNos.add(row.BundleNo);
    opNos.add(row.OpNo);
  }
  return {
    count: insertedRows.length + restoredRows.length,
    cutNoUpdatedCount: cutNoUpdatedRows.length,
    bundleNos,
    opNos,
  };
}

export interface RegisterCouponsResult {
  insertedCount: number;
  cutNoUpdatedCount: number;
  // Distinct BundleNo/OpNo values that appeared in a coupon this run
  // actually created (inserted or restored from a soft delete) — a subset
  // of the full selection whenever some of it was already generated in an
  // earlier run. Used to scope the style-bulletin/cut-detail snapshot to
  // just what's new (see coupons/route.ts) instead of re-snapshotting
  // bundles/operations that haven't changed.
  newBundleNos: string[];
  newOpNos: string[];
}

// Registers every card's coupon identity in dbo.QrCode_Coupon, chunked so
// thousands of coupons take a handful of round trips instead of one per
// coupon. Safe to call repeatedly — a code that's already active is
// skipped (not duplicated), while a code that was soft-deleted is restored
// (un-deleted) rather than staying permanently excluded — see
// insertCouponBatch. onProgress (optional) fires after each chunk with the
// running count of rows attempted so far (skips included) — it always
// reaches `total` regardless of how many rows turned out to be skips.
// insertedCount is the number of rows actually made available this run
// (inserted + restored), so a re-run against already-active bundles/
// operations can be reported as "0 new" rather than looking identical to a
// first-time generation, while a re-run over deleted ones correctly reports
// them back.
export async function registerCoupons(
  pool: sql.ConnectionPool,
  workOrder: string,
  cards: CouponCard[],
  insertedBy: string,
  generationId: string,
  onProgress?: (done: number, total: number) => void,
  department: CouponDepartment = "sewing",
): Promise<RegisterCouponsResult> {
  const rows = cards.map(({ bundle, op }) => ({
    couponCode: buildCouponCode(workOrder, bundle.bundleNo, op.opNo, department),
    bundleNo: bundle.bundleNo,
    opNo: op.opNo,
    section: op.section,
    cutNo: bundle.cutNo,
  }));

  const total = rows.length;
  let done = 0;
  let insertedCount = 0;
  let cutNoUpdatedCount = 0;
  const newBundleNos = new Set<string>();
  const newOpNos = new Set<string>();
  const merge = (r: InsertBatchResult) => {
    insertedCount += r.count;
    cutNoUpdatedCount += r.cutNoUpdatedCount;
    for (const b of r.bundleNos) newBundleNos.add(b);
    for (const o of r.opNos) newOpNos.add(o);
  };
  for (const batch of chunkEvenly(rows, CHUNK_COUNT)) {
    try {
      merge(
        await insertCouponBatch(
          pool,
          workOrder,
          department,
          batch,
          insertedBy,
          generationId,
        ),
      );
    } catch (err: unknown) {
      // 2627/2601 = unique constraint violation — two concurrent requests
      // raced on the same coupon(s) between the NOT EXISTS check and the
      // insert. Fall back to one-by-one for just this chunk so a rare
      // race doesn't fail the whole run; anything else is a real error.
      const num = (err as { number?: number }).number;
      if (num !== 2627 && num !== 2601) throw err;
      for (const row of batch) {
        try {
          merge(
            await insertCouponBatch(
              pool,
              workOrder,
              department,
              [row],
              insertedBy,
              generationId,
            ),
          );
        } catch (rowErr: unknown) {
          const rowNum = (rowErr as { number?: number }).number;
          if (rowNum !== 2627 && rowNum !== 2601) throw rowErr;
        }
      }
    }
    done += batch.length;
    onProgress?.(done, total);
  }
  return {
    insertedCount,
    cutNoUpdatedCount,
    newBundleNos: [...newBundleNos],
    newOpNos: [...newOpNos],
  };
}

export async function countCoupons(
  pool: sql.ConnectionPool,
  workOrder: string,
  department?: CouponDepartment,
): Promise<number> {
  const request = pool.request().input("workOrder", sql.NVarChar, workOrder);
  if (department) request.input("department", sql.NVarChar, department);
  const result = await request
    .query(
      `SELECT COUNT(*) AS total FROM dbo.QrCode_Coupon WHERE WorkOrder = @workOrder AND IsDeleted = 0${department ? " AND Department = @department" : ""}`,
    );
  return result.recordset[0].total;
}

// Soft-deletes coupons by code — dbo.QrCode_Coupon rows must never be hard
// DELETEd (see db/migrations/013_qrcode_coupon_soft_delete.sql). This is the
// only place that may ever write IsDeleted/DeletedAt/DeletedBy; no route
// calls it yet since no delete feature has been built, but any future one
// must go through this rather than issuing its own DELETE/UPDATE.
// Never deletes a scanned coupon. Returns how many rows were actually
// deleted, so a caller can detect coupons scanned/deleted concurrently
// (fewer than requested) and roll back its transaction.
export async function softDeleteCoupons(
  pool: sql.ConnectionPool | sql.Transaction,
  couponCodes: string[],
  deletedBy: string,
): Promise<number> {
  const codes = [...new Set(couponCodes)];
  let deleted = 0;
  for (const batch of chunk(codes, 2000)) {
    const request = pool.request();
    const placeholders = batch.map((code, i) => {
      request.input(`code${i}`, sql.NVarChar, code);
      return `@code${i}`;
    });
    const result = await request.input("deletedBy", sql.NVarChar, deletedBy).query(`
      UPDATE dbo.QrCode_Coupon
      SET IsDeleted = 1, DeletedAt = SYSUTCDATETIME(), DeletedBy = @deletedBy
      WHERE CouponCode IN (${placeholders.join(", ")}) AND IsDeleted = 0 AND IsScanned = 0
    `);
    deleted += result.rowsAffected[0] ?? 0;
  }
  return deleted;
}

// Distinct (BundleNo, OpNo) pairs already registered for a work order — lets
// the UI tell whether a given bundle+operation selection has coupons
// already, without pulling the (potentially thousands-of-rows) full coupon
// list just to check existence.
export async function getGeneratedPairs(
  pool: sql.ConnectionPool,
  workOrder: string,
  department?: CouponDepartment,
): Promise<{ bundleNo: string; opNo: string }[]> {
  const request = pool.request().input("workOrder", sql.NVarChar, workOrder);
  if (department) request.input("department", sql.NVarChar, department);
  const result = await request.query(`
      SELECT DISTINCT BundleNo, OpNo FROM dbo.QrCode_Coupon WHERE WorkOrder = @workOrder AND IsDeleted = 0${department ? " AND Department = @department" : ""}
    `);
  return result.recordset.map((r: { BundleNo: string; OpNo: string }) => ({
    bundleNo: r.BundleNo,
    opNo: r.OpNo,
  }));
}

/**
 * Resolves the persisted barcode payload for selected logical coupons.
 * Reprint flows use this rather than deriving a code again, preserving
 * labels generated before the department suffix was introduced.
 */
export async function getCouponCodesForPairs(
  pool: sql.ConnectionPool,
  workOrder: string,
  department: CouponDepartment,
  cards: CouponCard[],
): Promise<Map<string, string>> {
  if (cards.length === 0) return new Map();

  const result = await pool
    .request()
    .input("workOrder", sql.NVarChar, workOrder)
    .input("department", sql.NVarChar, department)
    .query<{ CouponCode: string; BundleNo: string; OpNo: string }>(`
      SELECT CouponCode, BundleNo, OpNo
      FROM dbo.QrCode_Coupon
      WHERE WorkOrder = @workOrder
        AND Department = @department
        AND IsDeleted = 0
    `);
  const requestedKeys = new Set(
    cards.map((card) => `${card.bundle.bundleNo}|${card.op.opNo}`),
  );
  return new Map(
    result.recordset
      .filter((row) => requestedKeys.has(`${row.BundleNo}|${row.OpNo}`))
      .map((row) => [`${row.BundleNo}|${row.OpNo}`, row.CouponCode]),
  );
}

export interface CouponListRow {
  Id: string | null;
  CouponCode: string;
  WorkOrder: string;
  BundleNo: string;
  OpNo: string;
  Section: string | null;
  IsScanned: boolean;
  InsertedAt: string;
  // Who generated the coupon. Only selected by listCoupons.
  CreatedBy?: string | null;
  CutNo?: string | null;
  OpName?: string | null;
  EmployeeCode?: string | null;
  EmployeeName?: string | null;
  ScanBy?: string | null;
  ScannedAt?: string | null;
  SystemScannedAt?: string | null;
}

export interface CouponListFilters {
  department?: CouponDepartment;
  fromBundle?: string;
  toBundle?: string;
  opNo?: string;
  section?: string;
  isScanned?: boolean;
  fromCut?: string;
  toCut?: string;
  employeeCode?: string;
  // yyyy-MM-dd scan-date bounds, already validated (see readScanDateRange).
  scannedFrom?: string;
  scannedTo?: string;
}

// Shared WHERE-clause builder for coupon lookups — bundleNo/opNo match by
// substring (coupons are looked up by partial entry); section/isScanned are
// exact matches (section comes from a dropdown of distinct values, see
// /api/coupons/suggestions?type=section). Applies the same inputs+conditions
// to whichever request object is passed in, so paginated and full-set
// queries stay in sync. An empty workOrder searches every work order
// (Coupon Tracing's cross-work-order lookup) — only use it with paginated
// queries, never listAllCoupons.
function applyCouponFilters(
  request: sql.Request,
  workOrder: string,
  filters: CouponListFilters,
) {
  const conditions = ["c.IsDeleted = 0"];
  if (workOrder) {
    conditions.push("c.WorkOrder = @workOrder");
    request.input("workOrder", sql.NVarChar, workOrder);
  }
  if (filters.department) {
    conditions.push("c.Department = @department");
    request.input("department", sql.NVarChar, filters.department);
  }

  if (filters.fromBundle) {
    conditions.push(
      "TRY_CAST(c.BundleNo AS INT) >= TRY_CAST(@fromBundle AS INT)",
    );
    request.input("fromBundle", sql.NVarChar, filters.fromBundle);
  }
  if (filters.toBundle) {
    conditions.push(
      "TRY_CAST(c.BundleNo AS INT) <= TRY_CAST(@toBundle AS INT)",
    );
    request.input("toBundle", sql.NVarChar, filters.toBundle);
  }
  if (filters.opNo) {
    conditions.push("c.OpNo LIKE @opNo");
    request.input("opNo", sql.NVarChar, `%${filters.opNo}%`);
  }
  if (filters.section) {
    conditions.push("c.Section = @section");
    request.input("section", sql.NVarChar, filters.section);
  }
  if (filters.isScanned !== undefined) {
    conditions.push("c.IsScanned = @isScanned");
    request.input("isScanned", sql.Bit, filters.isScanned);
  }
  if (normalizeCutNo(filters.fromCut)) {
    conditions.push(cutBoundSql("c.CutNo", "fromCut", "from"));
    request.input("fromCut", sql.NVarChar, normalizeCutNo(filters.fromCut));
  }
  if (normalizeCutNo(filters.toCut)) {
    conditions.push(cutBoundSql("c.CutNo", "toCut", "to"));
    request.input("toCut", sql.NVarChar, normalizeCutNo(filters.toCut));
  }
  if (filters.employeeCode) {
    conditions.push("c.EmployeeCode = @employeeCode");
    request.input("employeeCode", sql.NVarChar, filters.employeeCode);
  }
  const scanDate = couponTenureConditions("c", filters);
  if (scanDate.length > 0) {
    conditions.push(...scanDate);
    request.input("scannedFrom", sql.Date, filters.scannedFrom);
    request.input("scannedTo", sql.Date, filters.scannedTo);
  }
  return conditions.join(" AND ");
}

// OpName (indusPlus) and EmployeeName (hrms) used to be pulled in via
// OUTER APPLY/LEFT JOIN straight from the pitSystem query below — but
// QrCode_Coupon, StyleBullettinInt and the hrms workers view each live on a
// *different* SQL Server instance (see CONNECTION_STRINGS in db.ts), so a
// single query can never join across them; SQL Server just throws "Invalid
// object name" the moment it tries to resolve the other server's table.
// These fetch each side separately and get merged into the coupon rows in
// JS instead.

const opNameKey = (workOrder: string, opNo: string) =>
  `${workOrder}|${opNo}`;

// Op names keyed by work order + op code — the same op code can carry a
// different name on another work order's bulletin, and a cross-work-order
// listing mixes several. Callers pass the distinct work orders of the rows
// being returned (at most one page's worth, or the one traced work order).
async function fetchOpNamesByOpNo(
  workOrders: string[],
  department: CouponDepartment = "sewing",
): Promise<Map<string, string>> {
  if (workOrders.length === 0) return new Map();
  const pool = await getPool("pitSystem");
  const request = pool.request().input("department", sql.NVarChar, department);
  const woParams = workOrders.map((wo, i) => {
    request.input(`wo${i}`, sql.NVarChar, wo);
    return `@wo${i}`;
  });
  const result = await request.query(`
      WITH Latest AS (
        SELECT [Order No] AS WorkOrder, [Operation Code] AS OpNo, [Operation Name] AS OpName,
          ROW_NUMBER() OVER (
            PARTITION BY [Order No], [Operation Code] ORDER BY InsertedAt DESC
          ) AS rn
        FROM ${STYLE_BULLETIN_SNAPSHOT_TABLE}
        WHERE [Order No] IN (${woParams.join(", ")}) AND Department = @department AND IsDeleted = 0
      )
      SELECT WorkOrder, OpNo, OpName FROM Latest WHERE rn = 1
    `);
  return new Map(
    result.recordset.map((r) => [
      opNameKey(r.WorkOrder as string, r.OpNo as string),
      r.OpName as string,
    ]),
  );
}

// Chunked well under SQL Server's ~2100 parameter cap (see buildCouponRowsTable
// above for the same limit) — distinct scanners on one work order should
// never get close, but listAllCoupons is unpaginated so this stays correct
// even if it did.
const EMPLOYEE_CODE_CHUNK_SIZE = 500;

function distinctWorkOrders(rows: { WorkOrder: string }[]): string[] {
  return [...new Set(rows.map((row) => row.WorkOrder).filter(Boolean))];
}

function distinctEmployeeCodes(
  rows: { EmployeeCode?: string | null }[],
): number[] {
  const codes = new Set<number>();
  for (const row of rows) {
    const parsed = row.EmployeeCode ? Number(row.EmployeeCode) : NaN;
    if (Number.isInteger(parsed)) codes.add(parsed);
  }
  return [...codes];
}

async function fetchEmployeeNamesById(
  employeeCodes: number[],
): Promise<Map<number, string>> {
  if (employeeCodes.length === 0) return new Map();
  const pool = await getPool("hrms");
  const names = new Map<number, string>();
  for (const batch of chunk(employeeCodes, EMPLOYEE_CODE_CHUNK_SIZE)) {
    const request = pool.request();
    const placeholders = batch.map((code, i) => {
      request.input(`ec${i}`, sql.Int, code);
      return `@ec${i}`;
    });
    const result = await request.query(
      `SELECT EmployeeID, FirstName FROM ${WORKERS_VIEW} WHERE EmployeeID IN (${placeholders.join(", ")})`,
    );
    for (const row of result.recordset)
      names.set(row.EmployeeID, row.FirstName);
  }
  return names;
}

function attachNames<
  T extends { WorkOrder: string; OpNo: string; EmployeeCode?: string | null },
>(
  rows: T[],
  opNames: Map<string, string>,
  employeeNames: Map<number, string>,
): (T & { OpName: string | null; EmployeeName: string | null })[] {
  return rows.map((row) => ({
    ...row,
    OpName: opNames.get(opNameKey(row.WorkOrder, row.OpNo)) ?? null,
    EmployeeName: row.EmployeeCode
      ? (employeeNames.get(Number(row.EmployeeCode)) ?? null)
      : null,
  }));
}

// Server-side page of a work order's coupons — a work order can have
// thousands of rows, so this never loads the full set into the app.
// Backed by IX_QrCode_Coupon_WorkOrder; OFFSET/FETCH needs an ORDER BY.
export async function listCoupons(
  pool: sql.ConnectionPool,
  workOrder: string,
  page: number,
  pageSize: number,
  filters: CouponListFilters = {},
): Promise<{ rows: CouponListRow[]; total: number }> {
  const request = pool.request();
  const where = applyCouponFilters(request, workOrder, filters);

  const countRequest = pool.request();
  applyCouponFilters(countRequest, workOrder, filters);

  const [dataResult, countResult] = await Promise.all([
    request
      .input("offset", sql.Int, (page - 1) * pageSize)
      .input("pageSize", sql.Int, pageSize).query(`
        SELECT
          c.Id, c.CouponCode, c.WorkOrder, c.BundleNo, c.OpNo, c.Section, c.IsScanned, c.InsertedAt, c.CutNo,
          c.EmployeeCode, c.ScanBy,
          c.ScannedAt, c.SystemScannedAt,
          COALESCE(NULLIF(creator.DisplayName, ''), c.InsertedBy) AS CreatedBy
        FROM dbo.QrCode_Coupon c
        OUTER APPLY (
          SELECT TOP (1) u.DisplayName FROM dbo.Users u WHERE u.Email = c.InsertedBy
        ) creator
        WHERE ${where}
        ORDER BY c.WorkOrder, c.CouponCode
        OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
      `),
    countRequest.query(
      `SELECT COUNT(*) AS total FROM dbo.QrCode_Coupon c WHERE ${where}`,
    ),
  ]);
  const [opNames, employeeNames] = await Promise.all([
    fetchOpNamesByOpNo(
      distinctWorkOrders(dataResult.recordset),
      filters.department,
    ),
    fetchEmployeeNamesById(distinctEmployeeCodes(dataResult.recordset)),
  ]);
  return {
    rows: attachNames(dataResult.recordset, opNames, employeeNames),
    total: countResult.recordset[0].total,
  };
}

// Every coupon matching the filters, unpaginated — used for PDF generation
// where the whole filtered set has to be rendered, not one page of it.
export async function listAllCoupons(
  pool: sql.ConnectionPool,
  workOrder: string,
  filters: CouponListFilters = {},
): Promise<CouponListRow[]> {
  const request = pool.request();
  const where = applyCouponFilters(request, workOrder, filters);
  const [result, opNames] = await Promise.all([
    request.query(`
      SELECT
        c.Id, c.CouponCode, c.WorkOrder, c.BundleNo, c.OpNo, c.Section, c.IsScanned, c.InsertedAt, c.CutNo,
        c.EmployeeCode, c.ScanBy,
        c.ScannedAt, c.SystemScannedAt
      FROM dbo.QrCode_Coupon c
      WHERE ${where}
      ORDER BY c.CouponCode
    `),
    fetchOpNamesByOpNo(workOrder ? [workOrder] : [], filters.department),
  ]);
  const employeeNames = await fetchEmployeeNamesById(
    distinctEmployeeCodes(result.recordset),
  );
  return attachNames(result.recordset, opNames, employeeNames);
}
