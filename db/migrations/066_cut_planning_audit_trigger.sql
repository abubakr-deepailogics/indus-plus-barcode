-- Migration 066: Row-level audit trigger on dbo.CutPlanning (pilot for
-- dbo.AuditLog, see 065). Copy this shape per table; change the table name,
-- the PK column and the ignored/sensitive columns.
--
-- Before adding this trigger to another table, rewrite any
-- `OUTPUT inserted.x` without `INTO` on that table to `OUTPUT ... INTO @t`:
-- SQL Server rejects a bare OUTPUT on a table that has a trigger.
--
-- No-op updates aren't audited: rows whose values are identical apart from
-- the UpdatedAt/UpdatedBy stamp. The comparison is binary (BIN2) so a case-only
-- edit still counts as a change under the DB's case-insensitive collation.
--
-- CutPlanning saves soft-delete every active row and insert them again, so a
-- save shows up as one U (IsDeleted 0 -> 1) plus one I per row, not as
-- field-level edits.
-- Safe to re-run: CREATE OR ALTER.
EXEC(N'
CREATE OR ALTER TRIGGER dbo.trg_CutPlanning_Audit ON dbo.CutPlanning
AFTER INSERT, UPDATE, DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM inserted) AND NOT EXISTS (SELECT 1 FROM deleted) RETURN;

  DECLARE @uid   NVARCHAR(100) = CAST(SESSION_CONTEXT(N''UserId'')    AS NVARCHAR(100)),
          @email NVARCHAR(256) = CAST(SESSION_CONTEXT(N''UserEmail'') AS NVARCHAR(256)),
          @ip    NVARCHAR(45)  = CAST(SESSION_CONTEXT(N''Ip'')        AS NVARCHAR(45)),
          @ua    NVARCHAR(400) = CAST(SESSION_CONTEXT(N''UserAgent'') AS NVARCHAR(400)),
          @rid   NVARCHAR(64)  = CAST(SESSION_CONTEXT(N''RequestId'') AS NVARCHAR(64));

  WITH changes AS (
    SELECT COALESCE(i.Id, d.Id) AS Id,
           CASE WHEN d.Id IS NULL THEN ''I'' WHEN i.Id IS NULL THEN ''D'' ELSE ''U'' END AS Action,
           CASE WHEN d.Id IS NULL THEN NULL
                ELSE (SELECT d.* FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) END AS OldValues,
           CASE WHEN i.Id IS NULL THEN NULL
                ELSE (SELECT i.* FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) END AS NewValues
    FROM inserted i
    FULL OUTER JOIN deleted d ON i.Id = d.Id
  )
  INSERT dbo.AuditLog (TableName, RecordId, Action, OldValues, NewValues, UserId, UserEmail, IpAddress, UserAgent, RequestId)
  SELECT ''CutPlanning'', CAST(Id AS NVARCHAR(100)), Action, OldValues, NewValues, @uid, @email, @ip, @ua, @rid
  FROM changes
  WHERE Action <> ''U''
     OR JSON_MODIFY(JSON_MODIFY(OldValues, ''$.UpdatedAt'', NULL), ''$.UpdatedBy'', NULL) COLLATE Latin1_General_BIN2
     <> JSON_MODIFY(JSON_MODIFY(NewValues, ''$.UpdatedAt'', NULL), ''$.UpdatedBy'', NULL);
END
');
