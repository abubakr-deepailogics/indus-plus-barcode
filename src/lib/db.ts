import sql from "mssql";
import { logger } from "@/lib/logger";
import { getRequestContext, type RequestContext } from "@/lib/logger/context";

// ---------------------------------------------------------------------------
// Audit attribution. The dbo.AuditLog triggers (db/migrations/065+) read who
// made a change from SESSION_CONTEXT. Session context lives on the pooled
// connection and is still there for the next request that borrows it
// (verified), so EVERY query on an audited pool sets all keys again — to NULL
// outside a request — in the same batch. Every app write goes through
// request.query(), so no route can forget it.
// ---------------------------------------------------------------------------

/** Only this database has audit triggers; other pools are left untouched. */
const AUDITED_DATABASE: Database = "pitSystem";

const AUDIT_CONTEXT_KEYS = [
  ["UserId", 100],
  ["UserEmail", 256],
  ["Ip", 45],
  ["UserAgent", 400],
  ["RequestId", 64],
] as const;

type AuditKey = (typeof AUDIT_CONTEXT_KEYS)[number][0];

/**
 * Builds the `sp_set_session_context` prefix and its parameter values for one
 * query. Returns null when the command must not be prefixed: CREATE/ALTER
 * (VIEW/PROC/TRIGGER must be first in their batch). The prefix has no newline,
 * so SQL Server error line numbers still match the caller's SQL, and adds no
 * rowsAffected/recordset entries (verified), so callers' indexes don't shift.
 */
export function buildAuditContextPrefix(
  command: string,
  ctx: Pick<RequestContext, "userId" | "userEmail" | "ip" | "userAgent" | "requestId"> | undefined,
): { prefix: string; params: { name: string; maxLength: number; value: string | null }[] } | null {
  if (/^\s*(CREATE|ALTER)\s/i.test(command)) return null;
  const values: Record<AuditKey, string | undefined> = {
    UserId: ctx?.userId?.toString(),
    UserEmail: ctx?.userEmail,
    Ip: ctx?.ip,
    UserAgent: ctx?.userAgent,
    RequestId: ctx?.requestId,
  };
  let prefix = "";
  const params = AUDIT_CONTEXT_KEYS.map(([key, maxLength]) => {
    const name = `__audit${key}`;
    prefix += `EXEC sp_set_session_context N'${key}', @${name};`;
    return { name, maxLength, value: values[key]?.slice(0, maxLength) || null };
  });
  return { prefix, params };
}

// Pools whose queries carry audit context. On globalThis so dev HMR keeps it.
const AUDITED_POOLS_KEY = Symbol.for("indus.mssql.auditedPools");
const globalRefs = globalThis as unknown as Record<symbol, WeakSet<object> | undefined>;
const auditedPools = (globalRefs[AUDITED_POOLS_KEY] ??= new WeakSet<object>());

function isAuditedRequest(request: unknown): boolean {
  // request.parent is the pool, or a transaction whose parent is the pool.
  let node = (request as { parent?: unknown } | undefined)?.parent;
  for (let depth = 0; depth < 2 && node; depth++) {
    if (auditedPools.has(node as object)) return true;
    node = (node as { parent?: unknown }).parent;
  }
  return false;
}

// Patched once on the prototype so it covers pool and transaction requests:
// - audited pools: prefix the audit session context (above),
// - every query: attach the failing SQL text to the error (as `err.sqlText`),
//   so logs show WHICH query failed instead of a bare "ETIMEOUT". Only the
//   caller's SQL text is logged, never parameter values.
const PATCHED = Symbol.for("indus.mssql.queryPatch.v2");
type QueryFn = (command: string, callback?: unknown) => Promise<unknown>;
const requestProto = sql.Request.prototype as unknown as Record<symbol, boolean> & { query: QueryFn };
if (!requestProto[PATCHED]) {
  const originalQuery = requestProto.query;
  requestProto.query = function (this: unknown, command, callback) {
    if (callback) return originalQuery.call(this, command, callback);
    let sent = command;
    if (typeof command === "string" && isAuditedRequest(this)) {
      const audit = buildAuditContextPrefix(command, getRequestContext());
      if (audit) {
        const request = this as sql.Request;
        // A few read paths deliberately reuse one Request for more than one
        // query so their caller-defined parameters remain available. Refresh
        // our context parameters on those requests instead of adding them a
        // second time (mssql rejects duplicate parameter names).
        for (const p of audit.params) {
          request.replaceInput(p.name, sql.NVarChar(p.maxLength), p.value);
        }
        sent = audit.prefix + command;
      }
    }
    return originalQuery.call(this, sent).catch((err: unknown) => {
      if (err && typeof err === "object") {
        // Untrimmed, so the server's `lineNumber` lines up with this text.
        Object.assign(err, { sqlText: String(command).slice(0, 4000) });
      }
      throw err;
    });
  };
  requestProto[PATCHED] = true;
}

// Single source of truth for which DB backs which data:
// - indusPlus: cut report, style bulletin
// - pitSystem: any data pushed/written (coupons, scans, etc.)
// - hrms: worker info
const CONNECTION_STRINGS = {
  indusPlus: process.env.MSSQL_INDUS_PLUS_CONNECTION_STRING,
  pitSystem: process.env.MSSQL_PIT_SYSTEM_CONNECTION_STRING,
  hrms: process.env.MSSQL_HRMS_CONNECTION_STRING,
} as const;

export type Database = keyof typeof CONNECTION_STRINGS;

const pools: Partial<Record<Database, Promise<sql.ConnectionPool>>> = {};

export async function getPool(db: Database) {
  const connectionString = CONNECTION_STRINGS[db];
  if (!connectionString) {
    throw new Error(`Missing connection string env var for database "${db}"`);
  }
  if (!pools[db]) {
    // `new sql.ConnectionPool(...)` — NOT the package's shared `sql.connect()`.
    // That global helper (mssql/lib/global-connection.js) caches a single
    // module-level pool and silently ignores the config on every call after
    // the first: with 3 different servers here, whichever database connects
    // first would silently become the target for every other database's
    // queries too, surfacing as "Invalid object name" for perfectly valid
    // objects (they're being looked up on the wrong server entirely). Each
    // key needs its own real, independent pool instance.
    const pool = new sql.ConnectionPool(connectionString);
    if (db === AUDITED_DATABASE) auditedPools.add(pool);
    // An idle connection dropping emits 'error' on the pool; unhandled, that
    // crashes the process. Log it; the pool replaces broken connections itself.
    pool.on("error", (err) => logger.error("DB pool error", { db, err }));
    pools[db] = pool.connect().catch((err) => {
      // Don't cache a permanently-broken pool — a transient connect failure
      // (network blip, DB briefly unreachable) would otherwise wedge this
      // database for the rest of the process's life until restart.
      delete pools[db];
      throw err;
    });
  }
  return pools[db];
}

export { sql };

// indusPlus's real (production) SaleOrderPOCutDetailViewV1 exposes its
// business columns with spaces/symbols (e.g. "Work Order #") and carries no
// RowId, unlike the clean snake_case shape the rest of the app expects.
// These names are aliases only — WHERE/ORDER BY clauses in the *same*
// SELECT can't see them yet, so filter against the raw bracketed names
// (see cutDetailByFilter below for the common filtered-lookup case).
export const CUT_DETAIL_VIEW = "dbo.SaleOrderPOCutDetailViewV1";
export const STYLE_CARD_BOM_CONSUMPTION_TABLE = "dbo.S_StyleCardBOMConsumptionSAMView";
export const CUT_DETAIL_COLUMNS_SQL = `
  [Sale Order No] AS Sale_Order_No,
  [Customer Name] AS Customer_Name,
  [Work Order #] AS Work_Order,
  [Order Qty After % Add] AS Order_Qty_After_Add,
  Inseam,
  Size,
  Color,
  [Fabric Code(Main Body)] AS Fabric_Code_Main_Body,
  Wash,
  [Cut #] AS Cut,
  [Bundle Id] AS Bundle_Id,
  [Bundle Qty] AS Bundle_Qty,
  Shade,
  Shrinkage
`;

// Builds a query for a *filtered* cut-detail lookup with a synthesized
// RowId (the view has none). `whereSql` must use the raw bracketed column
// names (e.g. "[Work Order #] = @wo") and is applied in an inner CTE,
// **before** RowId is computed in the outer SELECT — do not merge these
// into one SELECT. ROW_NUMBER() is a blocking operator: once it's in the
// same step as the filter, SQL Server can't push the predicate down into
// the view anymore and instead sorts/numbers the entire (large) view before
// filtering, which reliably times out. Filtering first keeps the window
// function scoped to the already-small, already-filtered result.
export function cutDetailByFilter(
  whereSql: string,
  orderBy = "Cut, Bundle_Id",
) {
  return `
    WITH Filtered AS (
      SELECT ${CUT_DETAIL_COLUMNS_SQL}
      FROM ${CUT_DETAIL_VIEW}
      WHERE ${whereSql}
    )
    SELECT ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS RowId, *
    FROM Filtered
  `;
}

// Same normalization for indusPlus's style bulletin source. In production
// the table itself is named StyleBullettinInt (extra "t" — the real name,
// not a typo here) and its business columns are also space-separated.
export const STYLE_BULLETIN_TABLE = "dbo.StyleBullettinInt";

// Operations lookup also renamed in production: dbo.Operations -> dbo.S_OperationsCatalog.
// OperationCode/SkillLevel/Department (the only columns this app joins on)
// are named identically in both, so no column aliasing is needed — just the
// table name. Department here ("Sewing"/"Washing"/"Cutting"/"Finishing") is
// the actual department for that operation code, keyed 1:1 by OperationCode
// (verified no duplicate/conflicting rows) — it is the source of truth for
// department, NOT StyleBullettinInt's own Section column (a floor-layout
// subdivision like "Before Spray"/"Small Part", unrelated to department) and
// NOT a guess off Operation Name text.
export const OPERATIONS_CATALOG_TABLE = "dbo.S_OperationsCatalog";

// hrms has no dbo.Workers table — worker info is exposed as this view.
// EmployeeID/FirstName/DesignationName/ParentDepartment/DepartmentName (the
// columns this app reads) are named identically, so no aliasing is needed —
// just the table name, same as OPERATIONS_CATALOG_TABLE above. Query it only
// on the "hrms" pool (see CONNECTION_STRINGS) — hrms and pitSystem are
// different SQL Server instances, not just different databases on one
// server, so this view can never be joined in the same query as
// dbo.QrCode_Coupon/dbo.StyleBullettinInt; fetch separately and merge in JS.
// Also carries EmpStatus ('Active' for current employees) — every lookup
// against this view must filter WHERE EmpStatus = 'Active' so terminated/
// inactive employees never surface in search or scanning (see workers/route.ts).
export const WORKERS_VIEW = "dbo.S_EmpDataPITSView";

// Attendance/biometric-punch view, also hrms-only (see WORKERS_VIEW above).
// One row per EmployeeID per worked day, keyed by ShiftInDate/ShiftOutDate
// (a night shift can span midnight, hence checking both) — a day with no
// attendance at all simply has no row, rather than a row with a status
// flag, so "present" is existence of a matching row, not a column value.
// CheckInTime/CheckOutTime can each be individually null (a missed punch
// on one side) without meaning absent — only check EXISTS, never require
// both columns to be non-null.
export const ATTENDANCE_VIEW = "dbo.S_AttendancePITSView";

// See cutDetailByFilter above for why filtering happens before RowId is
// computed. `whereSql` must use the raw bracketed StyleBullettinInt names
// (e.g. "[Order No] = @wo").
export function styleBulletinByFilter(
  whereSql: string,
  orderBy = "Operation_Sequence",
) {
  return `
    WITH Filtered AS (
      SELECT
        [Sale order No] AS Sale_Order_No,
        [Customer Name] AS Customer_Name,
        [Order No] AS Order_No,
        sb.[Operation Code] AS Operation_Code,
        COALESCE(op.OperationName, sb.[Operation Name]) AS Operation_Name,
        COALESCE(op.Section, sb.Section) AS Section,
        [Operation Sequeance] AS Operation_Sequence,
        COALESCE(op.MachineType, sb.[Machine Type]) AS Machine_Type,
        COALESCE(op.PcRate, TRY_CAST(sb.[Piece Rate] AS FLOAT)) AS Piece_Rate,
        COALESCE(op.SAM, TRY_CAST(sb.[Smv/Sam] AS FLOAT)) AS Smv_Sam,
        COALESCE(op.Commission, TRY_CAST(sb.[UD_Commission] AS FLOAT), 0) AS Incentive,
        [First Operation Section Wise] AS First_Operation_Section_Wise,
        [Last Operation Section Wise] AS Last_Operation_Section_Wise,
        op.SkillLevel,
        op.Department
      FROM ${STYLE_BULLETIN_TABLE} sb
      LEFT JOIN ${OPERATIONS_CATALOG_TABLE} op ON sb.[Operation Code] = op.OperationCode
      WHERE ${whereSql}
    )
    SELECT ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS RowId, *
    FROM Filtered
  `;
}

// Combines a caller-supplied scan date (date-only — the coupon-scanning
// "Dated" picker, see InformationPanel.tsx, never carries a time) with the
// current time-of-day, so a scan against a backdated "Dated" value still
// records a real scan time instead of landing at literal midnight (which
// previously showed as a wrong, fixed ~5am once read back through the
// browser's local timezone). Falls back to GETDATE() entirely when no scan
// date was supplied. Caller must bind `@scanDate` as an input on the request.
export const SCANNED_AT_FROM_DATE_SQL = `
  COALESCE(
    CAST(TRY_CAST(NULLIF(@scanDate, '') AS DATE) AS DATETIME) + CAST(CAST(GETDATE() AS TIME) AS DATETIME),
    GETDATE()
  )
`;

// pitSystem-owned snapshots of the two tables above (see
// db/migrations/012_style_bulletin_snapshot.sql) — captured at coupon-
// generation time by style-bulletin-snapshot.service.ts, column-for-column
// identical to the Indus originals plus hidden Id/InsertedAt/InsertedBy.
// Report generation, coupon-scan enrichment, and report-subject resolution
// all read these instead of live indusPlus once a work order has been
// coupon-generated at least once — see coupon-enrichment.service.ts and
// report-summary-builder.service.ts.
export const STYLE_BULLETIN_SNAPSHOT_TABLE = "dbo.StyleBullettinInt";
export const CUT_DETAIL_SNAPSHOT_TABLE = "dbo.SaleOrderPOCutDetailViewV1";

// Same shape as styleBulletinByFilter, but against the pitSystem snapshot
// table — no S_OperationsCatalog join (that catalog is indusPlus-only and
// out of scope for the snapshot; SkillLevel/Department are not carried into
// the snapshot table, so callers reading from here get null for both,
// same as an unmatched LEFT JOIN would have produced).
// RowId ranks each key's rows by InsertedAt DESC (latest generation = 1) —
// the snapshot tables are append-only (021_style_bulletin_snapshot_append_only.sql),
// so a work order regenerated more than once now has multiple rows per
// natural key, and callers that dedupe by picking the lowest RowId must land
// on the most recently captured row, not an arbitrary/oldest one.
export function styleBulletinSnapshotByFilter(
  whereSql: string,
  orderBy = "Operation_Sequence",
) {
  return `
    WITH Filtered AS (
      SELECT
        [Sale order No] AS Sale_Order_No,
        [Customer Name] AS Customer_Name,
        [Order No] AS Order_No,
        [Operation Code] AS Operation_Code,
        [Operation Name] AS Operation_Name,
        Section,
        [Operation Sequeance] AS Operation_Sequence,
        [Machine Type] AS Machine_Type,
        [Piece Rate] AS Piece_Rate,
        [Smv/Sam] AS Smv_Sam,
        Incentive,
        [First Operation Section Wise] AS First_Operation_Section_Wise,
        [Last Operation Section Wise] AS Last_Operation_Section_Wise,
        CAST(NULL AS NVARCHAR(50)) AS SkillLevel,
        CAST(NULL AS NVARCHAR(50)) AS Department,
        InsertedAt
      FROM ${STYLE_BULLETIN_SNAPSHOT_TABLE}
      WHERE IsDeleted = 0 AND (${whereSql})
    )
    SELECT ROW_NUMBER() OVER (PARTITION BY Order_No, Operation_Code ORDER BY InsertedAt DESC) AS RowId, *
    FROM Filtered
    ORDER BY ${orderBy}
  `;
}

// Same shape as cutDetailByFilter, but against the pitSystem snapshot table.
export function cutDetailSnapshotByFilter(
  whereSql: string,
  orderBy = "Cut, Bundle_Id",
) {
  return `
    WITH Filtered AS (
      SELECT ${CUT_DETAIL_COLUMNS_SQL}, InsertedAt
      FROM ${CUT_DETAIL_SNAPSHOT_TABLE}
      WHERE IsDeleted = 0 AND (${whereSql})
    )
    SELECT ROW_NUMBER() OVER (PARTITION BY Work_Order, Bundle_Id ORDER BY InsertedAt DESC) AS RowId, *
    FROM Filtered
    ORDER BY ${orderBy}
  `;
}

export const CURRENT_PAY_CYCLE_START_SQL = `
  CASE
    WHEN DAY(GETDATE()) >= 24
      THEN DATEADD(day, 23, DATEADD(month, DATEDIFF(month, 0, GETDATE()), 0))
    ELSE DATEADD(day, 23, DATEADD(month, DATEDIFF(month, 0, GETDATE()) - 1, 0))
  END
`;

// JS-side mirror of CURRENT_PAY_CYCLE_START_SQL, for server code building a
// date range in JS rather than filtering with the raw SQL fragment above
// (e.g. a report scoped "this pay-cycle month" that also needs the range's
// boundaries in its response). Keep in sync with the SQL version and with
// EmployeeReportDashboard.tsx's client-side currentPayCycleStart() — same
// 24th-to-23rd rule in three separate spots because one is a SQL fragment,
// one runs server-side in JS, and one runs client-side before any request
// is made; a shared import isn't possible across all three.
export function currentPayCycleStart(now: Date = new Date()): Date {
  const day = now.getDate();
  const cycleMonth = day >= 24 ? now.getMonth() : now.getMonth() - 1;
  return new Date(now.getFullYear(), cycleMonth, 24);
}
