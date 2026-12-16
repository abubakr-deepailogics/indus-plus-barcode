import { getPool, sql } from "@/lib/db";
import { HttpError } from "@/lib/http-error";
import type { AuditLogEntry, AuditLogFilters, AuditLogPage, AuditLogRow } from "../types";
import { diffAuditValues, parseAuditJson, previewChanges } from "./audit-diff";

export const AUDIT_PAGE_SIZE = 100;

const SQL_INVALID_OBJECT = 208;

/** Turns "dbo.AuditLog doesn't exist yet" into a clear 503 instead of a generic 500. */
function rethrowIfNotSetUp(err: unknown): never {
  if ((err as { number?: number })?.number === SQL_INVALID_OBJECT) {
    throw new HttpError("The audit log isn't set up on this database yet (migrations 065–067).", 503);
  }
  throw err;
}

type DbRow = {
  AuditId: string | number;
  ChangedAt: Date;
  TableName: string;
  RecordId: string;
  Action: string;
  UserId: string | null;
  UserEmail: string | null;
  IpAddress: string | null;
  RequestId: string | null;
  DbLogin: string;
  OldValues: string | null;
  NewValues: string | null;
};

function toRow(r: DbRow): AuditLogRow {
  const { preview, more } = previewChanges(r.Action, r.TableName, parseAuditJson(r.OldValues), parseAuditJson(r.NewValues));
  return {
    auditId: String(r.AuditId),
    changedAt: r.ChangedAt.toISOString(),
    tableName: r.TableName,
    recordId: r.RecordId,
    action: r.Action,
    userId: r.UserId,
    userEmail: r.UserEmail,
    ipAddress: r.IpAddress,
    requestId: r.RequestId,
    dbLogin: r.DbLogin,
    changePreview: preview,
    moreChanges: more,
  };
}

/**
 * A row change made outside the app: no request id. Every request through the
 * app carries one (withRoute), whether or not a user is signed in; SSMS,
 * scripts and imports don't. Auth events are written by the app itself.
 */
const OUTSIDE_APP_SQL = "RequestId IS NULL AND TableName <> N'Auth'";

const BASE_COLUMNS = "AuditId, ChangedAt, TableName, RecordId, Action, UserId, UserEmail, IpAddress, RequestId, DbLogin";
// The list only needs the payload where it shows a preview (updates, sign-in
// events); inserts and deletes can carry whole rows, so they're left out.
const LIST_COLUMNS = `${BASE_COLUMNS},
  CASE WHEN Action = 'U' THEN OldValues END AS OldValues,
  CASE WHEN Action = 'U' OR TableName = N'Auth' THEN NewValues END AS NewValues`;

/**
 * One numbered page, newest first, AUDIT_PAGE_SIZE rows, plus the total match
 * count. A page past the end (e.g. after a purge) is moved to the last page.
 */
export async function listAuditLog(filters: AuditLogFilters, page: number): Promise<AuditLogPage> {
  const pool = await getPool("pitSystem");
  const request = pool
    .request()
    .input("size", sql.Int, AUDIT_PAGE_SIZE)
    .input("page", sql.Int, Math.max(1, Math.floor(page)));
  const where: string[] = [];

  if (filters.from) {
    request.input("from", sql.DateTime2, new Date(filters.from));
    where.push("ChangedAt >= @from");
  }
  if (filters.to) {
    request.input("to", sql.DateTime2, new Date(filters.to));
    where.push("ChangedAt < @to");
  }
  if (filters.table) {
    request.input("table", sql.NVarChar(128), filters.table);
    where.push("TableName = @table");
  }
  if (filters.action) {
    request.input("action", sql.VarChar(30), filters.action);
    where.push("Action = @action");
  }
  if (filters.user) {
    // Escape LIKE wildcards so "a_b" matches literally.
    request.input("user", sql.NVarChar(260), `%${filters.user.replace(/[[%_]/g, "[$&]")}%`);
    where.push("UserEmail LIKE @user");
  }
  if (filters.recordId) {
    request.input("recordId", sql.NVarChar(100), filters.recordId);
    where.push("RecordId = @recordId");
  }
  if (filters.outsideApp) {
    // Every request through the app has a request id; SSMS/scripts/imports don't.
    where.push(OUTSIDE_APP_SQL);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  try {
    // One round trip: count, clamp the page, fetch it.
    const result = await request.query(`
      DECLARE @total BIGINT = (SELECT COUNT_BIG(*) FROM dbo.AuditLog ${whereSql});
      DECLARE @pages INT = CASE WHEN @total = 0 THEN 1 ELSE CAST((@total + @size - 1) / @size AS INT) END;
      DECLARE @p INT = CASE WHEN @page > @pages THEN @pages ELSE @page END;
      SELECT @total AS Total, @p AS Page, @pages AS Pages;
      SELECT ${LIST_COLUMNS}
      FROM dbo.AuditLog
      ${whereSql}
      ORDER BY AuditId DESC
      OFFSET (@p - 1) * @size ROWS FETCH NEXT @size ROWS ONLY;
    `);
    const recordsets = result.recordsets as unknown as [{ Total: number | string; Page: number; Pages: number }[], DbRow[]];
    const meta = recordsets[0][0];
    return {
      rows: recordsets[1].map(toRow),
      page: meta.Page,
      pageSize: AUDIT_PAGE_SIZE,
      total: Number(meta.Total),
      totalPages: meta.Pages,
    };
  } catch (err) {
    rethrowIfNotSetUp(err);
  }
}

export async function getAuditEntry(auditId: string): Promise<AuditLogEntry | null> {
  const pool = await getPool("pitSystem");
  try {
    const result = await pool
      .request()
      .input("auditId", sql.BigInt, auditId)
      .query<DbRow & { UserAgent: string | null }>(`
        SELECT ${BASE_COLUMNS}, UserAgent, OldValues, NewValues
        FROM dbo.AuditLog
        WHERE AuditId = @auditId
      `);
    const r = result.recordset[0];
    if (!r) return null;
    return {
      ...toRow(r),
      userAgent: r.UserAgent,
      changes: diffAuditValues(parseAuditJson(r.OldValues), parseAuditJson(r.NewValues)),
    };
  } catch (err) {
    rethrowIfNotSetUp(err);
  }
}

/**
 * Row changes made outside the app since `since` (SSMS, a script, an import),
 * optionally only those newer than audit id `after` (what a viewer already
 * marked as seen). Grouped by table and SQL login for the alert.
 */
export async function summarizeOutsideAppChanges(
  since: Date,
  after: string | null = null,
): Promise<{ total: number; latestAuditId: string | null; groups: { tableName: string; dbLogin: string; count: number }[] }> {
  const pool = await getPool("pitSystem");
  try {
    const request = pool.request().input("since", sql.DateTime2, since);
    if (after) request.input("after", sql.BigInt, after);
    const result = await request.query<{ TableName: string; DbLogin: string; Count: number; LatestId: string | number }>(`
      SELECT TableName, DbLogin, COUNT(*) AS Count, MAX(AuditId) AS LatestId
      FROM dbo.AuditLog
      WHERE ChangedAt >= @since AND ${OUTSIDE_APP_SQL}${after ? " AND AuditId > @after" : ""}
      GROUP BY TableName, DbLogin
      ORDER BY COUNT(*) DESC
    `);
    const groups = result.recordset.map((r) => ({ tableName: r.TableName, dbLogin: r.DbLogin, count: r.Count }));
    const latest = result.recordset.reduce<bigint | null>((max, r) => {
      const id = BigInt(r.LatestId);
      return max === null || id > max ? id : max;
    }, null);
    return { total: groups.reduce((sum, g) => sum + g.count, 0), latestAuditId: latest === null ? null : String(latest), groups };
  } catch (err) {
    rethrowIfNotSetUp(err);
  }
}

/** Tables that currently have an audit trigger, plus "Auth" for sign-in events. */
export async function listAuditedTables(): Promise<string[]> {
  const pool = await getPool("pitSystem");
  const result = await pool.request().query<{ name: string }>(`
    SELECT OBJECT_NAME(parent_id) AS name
    FROM sys.triggers
    WHERE name LIKE N'trg[_]%[_]Audit' AND parent_class = 1
    ORDER BY name
  `);
  return ["Auth", ...result.recordset.map((r) => r.name).filter(Boolean)];
}
