import { getPool, sql } from "@/lib/db";
import { HttpError } from "@/lib/http-error";
import type { AuditLogEntry, AuditLogFilters, AuditLogPage, AuditLogRow } from "../types";
import { diffAuditValues, parseAuditJson } from "./audit-diff";

export const AUDIT_PAGE_SIZE = 200;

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
};

function toRow(r: DbRow): AuditLogRow {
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
  };
}

const LIST_COLUMNS = "AuditId, ChangedAt, TableName, RecordId, Action, UserId, UserEmail, IpAddress, RequestId, DbLogin";

/** Newest first, AUDIT_PAGE_SIZE at a time; `before` is the previous page's nextBefore. */
export async function listAuditLog(filters: AuditLogFilters, before: string | null): Promise<AuditLogPage> {
  const pool = await getPool("pitSystem");
  const request = pool.request().input("take", sql.Int, AUDIT_PAGE_SIZE + 1);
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
    where.push("UserId IS NULL AND TableName <> N'Auth'");
  }
  if (before) {
    request.input("before", sql.BigInt, before);
    where.push("AuditId < @before");
  }

  try {
    const result = await request.query<DbRow>(`
      SELECT TOP (@take) ${LIST_COLUMNS}
      FROM dbo.AuditLog
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY AuditId DESC
    `);
    const rows = result.recordset.map(toRow);
    const hasMore = rows.length > AUDIT_PAGE_SIZE;
    const page = hasMore ? rows.slice(0, AUDIT_PAGE_SIZE) : rows;
    return { rows: page, nextBefore: hasMore ? page[page.length - 1].auditId : null };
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
      .query<DbRow & { UserAgent: string | null; OldValues: string | null; NewValues: string | null }>(`
        SELECT ${LIST_COLUMNS}, UserAgent, OldValues, NewValues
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
 * Row changes with no app user since `since`: made in SSMS, by a script or an
 * import, not through the app. Grouped by table and SQL login for the alert.
 */
export async function summarizeOutsideAppChanges(since: Date): Promise<{ total: number; groups: { tableName: string; dbLogin: string; count: number }[] }> {
  const pool = await getPool("pitSystem");
  try {
    const result = await pool
      .request()
      .input("since", sql.DateTime2, since)
      .query<{ TableName: string; DbLogin: string; Count: number }>(`
        SELECT TableName, DbLogin, COUNT(*) AS Count
        FROM dbo.AuditLog
        WHERE ChangedAt >= @since AND UserId IS NULL AND TableName <> N'Auth'
        GROUP BY TableName, DbLogin
        ORDER BY COUNT(*) DESC
      `);
    const groups = result.recordset.map((r) => ({ tableName: r.TableName, dbLogin: r.DbLogin, count: r.Count }));
    return { total: groups.reduce((sum, g) => sum + g.count, 0), groups };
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
