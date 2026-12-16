import { getPool, sql } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getRequestContext } from "@/lib/logger/context";
import type { AuthEventAction } from "../types";

type AuthEvent = {
  /** What the event is about: the user id, or the attempted email for a failed sign-in. */
  recordId: string | number;
  /** Who did it. Null for an anonymous failed sign-in. */
  actor: { userId: number; email: string } | null;
  /** Extra facts for the log (reason, target user). Never a password. */
  details?: Record<string, string | number | boolean | null>;
};

/**
 * Records a sign-in or password event in dbo.AuditLog with TableName 'Auth'.
 * Row changes are audited by triggers (db/migrations/067); these events aren't
 * row changes, so the auth routes record them here. IP, user agent and request
 * id come from the request context (withRoute).
 *
 * Never throws: a failed audit write is logged to the error log and the auth
 * flow carries on, so a database hiccup can't lock everyone out.
 */
export async function recordAuthEvent(action: AuthEventAction, event: AuthEvent): Promise<void> {
  const ctx = getRequestContext();
  try {
    const pool = await getPool("pitSystem");
    await pool
      .request()
      .input("recordId", sql.NVarChar(100), String(event.recordId).trim().slice(0, 100) || "(empty)")
      .input("action", sql.VarChar(30), action)
      .input("details", sql.NVarChar(sql.MAX), event.details ? JSON.stringify(event.details) : null)
      .input("userId", sql.NVarChar(100), event.actor ? String(event.actor.userId) : null)
      .input("userEmail", sql.NVarChar(256), event.actor?.email.slice(0, 256) ?? null)
      .input("ip", sql.NVarChar(45), ctx?.ip?.slice(0, 45) ?? null)
      .input("userAgent", sql.NVarChar(400), ctx?.userAgent?.slice(0, 400) ?? null)
      .input("requestId", sql.NVarChar(64), ctx?.requestId ?? null)
      .query(`
        INSERT dbo.AuditLog (TableName, RecordId, Action, NewValues, UserId, UserEmail, IpAddress, UserAgent, RequestId)
        VALUES (N'Auth', @recordId, @action, @details, @userId, @userEmail, @ip, @userAgent, @requestId)
      `);
  } catch (err) {
    logger.error("Failed to record auth event", { err, action, recordId: String(event.recordId).slice(0, 100) });
  }
}
