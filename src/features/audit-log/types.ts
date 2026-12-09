/** One dbo.AuditLog row as listed (no JSON payload; that loads when a row is opened). */
export type AuditLogRow = {
  auditId: string; // BIGINT, sent as a string
  changedAt: string; // ISO, UTC
  tableName: string; // audited table, or "Auth" for sign-in/password events
  recordId: string;
  action: string; // I / U / D from triggers, or an auth event (LOGIN, LOGIN_FAILED, ...)
  userId: string | null; // NULL = changed outside the app (or an anonymous failed sign-in)
  userEmail: string | null;
  ipAddress: string | null;
  requestId: string | null;
  dbLogin: string; // SQL login that made the change
};

export type AuditLogFilters = {
  from?: string; // ISO instant, inclusive
  to?: string; // ISO instant, exclusive
  table?: string;
  action?: string;
  user?: string; // part of the email
  recordId?: string; // exact
  outsideApp?: boolean; // only row changes with no app user (SSMS, scripts)
};

export type AuditLogPage = {
  rows: AuditLogRow[];
  /** Pass back as `before` to load the next (older) page; null when there is none. */
  nextBefore: string | null;
};

export type AuditChange = {
  column: string;
  oldValue: unknown;
  newValue: unknown;
};

/** A single entry with its payload, for the detail view. */
export type AuditLogEntry = AuditLogRow & {
  userAgent: string | null;
  /** Created: every column. Updated: only the columns that changed. Deleted: every column. Auth: the event details. */
  changes: AuditChange[];
};

export type AuditAlert = {
  /** Row changes with no app user (SSMS, scripts) within the window. */
  outsideAppChanges: number;
  windowDays: number;
  since: string; // ISO
};
