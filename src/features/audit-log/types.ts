/** One dbo.AuditLog row as listed (no JSON payload; that loads when a row is opened). */
export type AuditLogRow = {
  auditId: string; // BIGINT, sent as a string
  changedAt: string; // ISO, UTC
  tableName: string; // audited table, or "Auth" for sign-in/password events
  recordId: string;
  action: string; // I / U / D from triggers, or an auth event (LOGIN, LOGIN_FAILED, ...)
  userId: string | null; // NULL = no signed-in user (outside the app, or an anonymous request)
  userEmail: string | null;
  ipAddress: string | null;
  requestId: string | null; // NULL = changed outside the app (SSMS, scripts)
  dbLogin: string; // SQL login that made the change
  /** Up to 3 changed columns (updates, UpdatedAt/UpdatedBy left out) or event details (Auth). Empty for inserts/deletes. */
  changePreview: AuditChange[];
  /** How many more changes there are beyond the preview. */
  moreChanges: number;
};

export type AuditLogFilters = {
  from?: string; // ISO instant, inclusive
  to?: string; // ISO instant, exclusive
  table?: string;
  action?: string;
  user?: string; // part of the email
  recordId?: string; // exact
  outsideApp?: boolean; // only row changes made outside the app (no request id)
};

export type AuditLogPage = {
  rows: AuditLogRow[];
  page: number; // 1-based; may be lower than requested if that page no longer exists
  pageSize: number;
  total: number; // rows matching the filters
  totalPages: number; // at least 1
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
  /** Row changes made outside the app (SSMS, scripts) within the window, newer than `after` if given. */
  outsideAppChanges: number;
  /** Newest such change, to mark the alert as seen up to here. Null when there are none. */
  latestAuditId: string | null;
  windowDays: number;
  since: string; // ISO
};
