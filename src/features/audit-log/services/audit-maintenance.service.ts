import { getPool, sql } from "@/lib/db";
import { logger } from "@/lib/logger";
import { summarizeOutsideAppChanges } from "./audit-log.service";

const RUN_AT_HOUR = 2; // 02:00 server-local time, outside factory shifts
const DEFAULT_RETENTION_MONTHS = 24;
const MIN_RETENTION_MONTHS = 12; // dbo.usp_Audit_Purge refuses less

/** AUDIT_RETENTION_MONTHS, clamped to at least 12; default 24. */
export function retentionMonths(raw = process.env.AUDIT_RETENTION_MONTHS): number {
  const parsed = Number(raw);
  if (!raw?.trim() || !Number.isInteger(parsed)) return DEFAULT_RETENTION_MONTHS;
  return Math.max(MIN_RETENTION_MONTHS, parsed);
}

/** Milliseconds from `now` until the next `hour`:00 local time (always > 0). */
export function msUntilNextRun(now: Date, hour = RUN_AT_HOUR): number {
  const next = new Date(now);
  next.setHours(hour, 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

/**
 * One maintenance pass: delete audit rows past retention, then warn in the
 * error log about row changes made outside the app in the last 24 hours.
 * Never throws; failures go to the error log.
 */
export async function runAuditMaintenance(now = new Date()): Promise<void> {
  try {
    const keep = retentionMonths();
    const pool = await getPool("pitSystem");
    const result = await pool
      .request()
      .input("keep", sql.Int, keep)
      .query<{ Deleted: number | string; Cutoff: Date }>("EXEC dbo.usp_Audit_Purge @KeepMonths = @keep");
    const deleted = Number(result.recordset[0]?.Deleted ?? 0);
    if (deleted > 0) logger.warn("Audit log: purged old entries", { deleted, keepMonths: keep, cutoff: result.recordset[0]?.Cutoff });

    const outside = await summarizeOutsideAppChanges(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    if (outside.total > 0) {
      logger.warn("Audit log: data changed outside the app in the last 24 hours", { total: outside.total, byTableAndLogin: outside.groups });
    }
  } catch (err) {
    logger.error("Audit log maintenance failed", err);
  }
}

const STARTED = Symbol.for("indus.audit.maintenanceScheduled");

/**
 * Schedules runAuditMaintenance nightly at 02:00 in this server process.
 * Called once from instrumentation.ts. Safe if two app processes both run it
 * (prod + prod:side): the purge is idempotent.
 */
export function scheduleAuditMaintenance(): void {
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[STARTED]) return;
  g[STARTED] = true;
  const scheduleNext = () => {
    // unref: never keeps the process alive on its own.
    setTimeout(async () => {
      await runAuditMaintenance();
      scheduleNext();
    }, msUntilNextRun(new Date())).unref();
  };
  scheduleNext();
}

// ponytail self-check (not auto-run). Verify with:
//   npx tsx -e "import('./src/features/audit-log/services/audit-maintenance.service').then(m => m.demo())"
export function demo() {
  const at = (h: number, m: number) => new Date(2026, 11, 7, h, m, 0, 0);
  const hours = (ms: number) => ms / 3_600_000;
  console.assert(hours(msUntilNextRun(at(1, 0))) === 1, "01:00 -> next run in 1h");
  console.assert(hours(msUntilNextRun(at(2, 0))) === 24, "exactly 02:00 -> tomorrow, not now");
  console.assert(hours(msUntilNextRun(at(14, 30))) === 11.5, "14:30 -> 11.5h");
  console.assert(retentionMonths(undefined) === 24 && retentionMonths("") === 24 && retentionMonths("abc") === 24, "default 24");
  console.assert(retentionMonths("6") === 12 && retentionMonths("36") === 36 && retentionMonths("12.5") === 24, "clamped to >= 12, integers only");
  // eslint-disable-next-line no-console -- self-check demo output
  console.log("audit-maintenance demo OK");
}
