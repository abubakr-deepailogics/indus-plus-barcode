-- Migration 065: Central row-level audit log.
-- Per-table AFTER INSERT/UPDATE/DELETE triggers (066+) write one row per
-- changed record here, in the same transaction as the change, so a rolled-back
-- write leaves no audit row and raw SQL / bulk changes are caught too.
-- Who/where comes from SESSION_CONTEXT, which the app sets on every pitSystem
-- query (src/lib/db.ts). UserId NULL = change made outside the app (SSMS,
-- scripts, imports): DbLogin still says which SQL login did it. Monitor those.
-- Auth events (login, failed login, logout, password reset) aren't row changes,
-- so the auth routes insert those here directly with TableName = 'Auth'.
-- Safe to re-run: the table is only created if missing; the view is CREATE OR ALTER.
IF OBJECT_ID('dbo.AuditLog', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.AuditLog (
    AuditId   BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AuditLog PRIMARY KEY CLUSTERED,
    TableName SYSNAME        NOT NULL,
    RecordId  NVARCHAR(100)  NOT NULL,
    Action    VARCHAR(30)    NOT NULL, -- I/U/D from triggers; LOGIN, LOGIN_FAILED, LOGOUT, PASSWORD_CHANGED,
                                       -- PASSWORD_CHANGE_FAILED, PASSWORD_RESET from the auth routes
    OldValues NVARCHAR(MAX)  NULL, -- JSON row before the change (NULL on insert)
    NewValues NVARCHAR(MAX)  NULL, -- JSON row after the change (NULL on delete)
    UserId    NVARCHAR(100)  NULL,
    UserEmail NVARCHAR(256)  NULL, -- snapshot at change time; UserId is the stable reference
    IpAddress NVARCHAR(45)   NULL,
    UserAgent NVARCHAR(400)  NULL,
    RequestId NVARCHAR(64)   NULL, -- same id as the x-request-id header / app log lines
    DbLogin   SYSNAME        NOT NULL CONSTRAINT DF_AuditLog_DbLogin DEFAULT ORIGINAL_LOGIN(),
    ChangedAt DATETIME2(3)   NOT NULL CONSTRAINT DF_AuditLog_ChangedAt DEFAULT SYSUTCDATETIME()
  ) WITH (DATA_COMPRESSION = PAGE);

  CREATE INDEX IX_AuditLog_Table_Record ON dbo.AuditLog (TableName, RecordId, ChangedAt DESC) WITH (DATA_COMPRESSION = PAGE);
  CREATE INDEX IX_AuditLog_User         ON dbo.AuditLog (UserId, ChangedAt DESC)              WITH (DATA_COMPRESSION = PAGE);
  CREATE INDEX IX_AuditLog_ChangedAt    ON dbo.AuditLog (ChangedAt DESC)                      WITH (DATA_COMPRESSION = PAGE);
END;

-- One row per changed column of each update. Triggers write JSON with
-- INCLUDE_NULL_VALUES, so a value set to NULL still shows up as a key here.
EXEC(N'
CREATE OR ALTER VIEW dbo.vw_Audit_Changes AS
SELECT a.AuditId, a.ChangedAt, a.TableName, a.RecordId, a.UserId, a.UserEmail, a.IpAddress, a.RequestId,
       n.[key] AS ColumnName, o.[value] AS OldValue, n.[value] AS NewValue
FROM dbo.AuditLog a
CROSS APPLY OPENJSON(a.NewValues) n
OUTER APPLY (SELECT [value] FROM OPENJSON(a.OldValues) WHERE [key] = n.[key]) o
WHERE a.Action = ''U''
  AND o.[value] COLLATE Latin1_General_BIN2 IS DISTINCT FROM n.[value]; -- NULL-safe, case-sensitive
');
