-- Migration 067: Audit triggers on the business tables (see 065, 066).
--
-- dbo.usp_Audit_CreateTrigger generates dbo.trg_<Table>_Audit from one template
-- (the one tested in 066), so every audited table behaves the same:
-- - one dbo.AuditLog row per changed record, in the same transaction;
-- - who/where from SESSION_CONTEXT (set by src/lib/db.ts on every query);
-- - no-op updates (only UpdatedAt/UpdatedBy or other ignored columns changed)
--   are skipped; the compare is binary, so case-only edits count;
-- - excluded columns (secrets, file blobs) are never stored, but a change to
--   one still writes a U row (with no visible diff), e.g. a password change.
--
-- To audit a new table later: rewrite any bare `OUTPUT inserted.x` on it to
-- `OUTPUT ... INTO @t` first (SQL Server rejects a bare OUTPUT on a table
-- with a trigger), then add one EXEC line below in a new migration.
--
-- Not audited: QrCode_Coupon_ActionHistory (already a history log),
-- StyleBullettinInt / SaleOrderPOCutDetailViewV1 (append-only snapshots of ERP
-- data, no primary key), UserPermissions (no longer written; replaced by
-- permission cards).
--
-- Safe to re-run: CREATE OR ALTER everywhere.

EXEC(N'
CREATE OR ALTER PROCEDURE dbo.usp_Audit_CreateTrigger
  @Table          SYSNAME,                               -- table in dbo
  @KeyColumns     NVARCHAR(400),                         -- primary key column(s), comma-separated
  @ExcludeColumns NVARCHAR(400) = NULL,                  -- never stored: secrets, file blobs
  @IgnoreColumns  NVARCHAR(400) = N''UpdatedAt,UpdatedBy'' -- stored, but a change to only these isn''t audited
AS
BEGIN
  -- Generates dbo.trg_<Table>_Audit (AFTER INSERT/UPDATE/DELETE -> dbo.AuditLog)
  -- from one template, so every audited table behaves the same. Re-run it after
  -- renaming a key column. New columns are picked up automatically (d.* / i.*).
  SET NOCOUNT ON;
  DECLARE @fullName NVARCHAR(300) = N''dbo.'' + QUOTENAME(@Table);
  IF OBJECT_ID(@fullName, ''U'') IS NULL
    THROW 50001, ''usp_Audit_CreateTrigger: table not found in dbo.'', 1;

  DECLARE @cols TABLE (kind CHAR(1), name SYSNAME, ord INT);
  INSERT @cols SELECT ''K'', LTRIM(RTRIM(value)), ordinal FROM STRING_SPLIT(@KeyColumns, '','', 1) WHERE LTRIM(RTRIM(value)) <> '''';
  INSERT @cols SELECT ''X'', LTRIM(RTRIM(value)), ordinal FROM STRING_SPLIT(ISNULL(@ExcludeColumns, ''''), '','', 1) WHERE LTRIM(RTRIM(value)) <> '''';
  INSERT @cols SELECT ''G'', LTRIM(RTRIM(value)), ordinal FROM STRING_SPLIT(ISNULL(@IgnoreColumns, ''''), '','', 1) WHERE LTRIM(RTRIM(value)) <> '''';

  -- A typo in a key or excluded column would break the join or store a secret: refuse.
  IF NOT EXISTS (SELECT 1 FROM @cols WHERE kind = ''K'')
     OR EXISTS (SELECT 1 FROM @cols WHERE kind IN (''K'', ''X'') AND COL_LENGTH(@fullName, name) IS NULL)
    THROW 50002, ''usp_Audit_CreateTrigger: missing or unknown key/excluded column.'', 1;
  -- Ignored columns are optional per table (the UpdatedAt/UpdatedBy default).
  DELETE @cols WHERE kind = ''G'' AND COL_LENGTH(@fullName, name) IS NULL;

  DECLARE @firstKey NVARCHAR(300) =
    (SELECT TOP 1 QUOTENAME(name) FROM @cols WHERE kind = ''K'' ORDER BY ord);
  DECLARE @join NVARCHAR(MAX) =
    (SELECT STRING_AGG(CAST(N''i.'' + QUOTENAME(name) + N'' = d.'' + QUOTENAME(name) AS NVARCHAR(MAX)), N'' AND '') WITHIN GROUP (ORDER BY ord)
     FROM @cols WHERE kind = ''K'');
  DECLARE @recordId NVARCHAR(MAX) =
    (SELECT CASE WHEN COUNT(*) = 1
              THEN N''CAST('' + MAX(N''COALESCE(i.'' + QUOTENAME(name) + N'', d.'' + QUOTENAME(name) + N'')'') + N'' AS NVARCHAR(100))''
              ELSE N''LEFT(CONCAT_WS(N''''|'''', ''
                   + STRING_AGG(CAST(N''COALESCE(i.'' + QUOTENAME(name) + N'', d.'' + QUOTENAME(name) + N'')'' AS NVARCHAR(MAX)), N'', '') WITHIN GROUP (ORDER BY ord)
                   + N''), 100)''
            END
     FROM @cols WHERE kind = ''K'');

  -- Stored JSON = raw row minus excluded columns. No-op check = raw row minus
  -- ignored columns, so a change to an excluded column (e.g. a password) still
  -- writes a U row, without its value.
  DECLARE @storedOld NVARCHAR(MAX) = N''RawOld'', @storedNew NVARCHAR(MAX) = N''RawNew'',
          @cmpOld NVARCHAR(MAX) = N''RawOld'', @cmpNew NVARCHAR(MAX) = N''RawNew'',
          @kind CHAR(1), @name SYSNAME, @path NVARCHAR(600);
  DECLARE strip CURSOR LOCAL FAST_FORWARD FOR
    SELECT kind, name FROM @cols WHERE kind IN (''X'', ''G'') ORDER BY kind, ord;
  OPEN strip;
  FETCH NEXT FROM strip INTO @kind, @name;
  WHILE @@FETCH_STATUS = 0
  BEGIN
    SET @path = N''N''''$."'' + REPLACE(STRING_ESCAPE(@name, ''json''), N'''''''', N'''''''''''') + N''"'''''';
    IF @kind = ''X''
      SELECT @storedOld = N''JSON_MODIFY('' + @storedOld + N'', '' + @path + N'', NULL)'',
             @storedNew = N''JSON_MODIFY('' + @storedNew + N'', '' + @path + N'', NULL)'';
    ELSE
      SELECT @cmpOld = N''JSON_MODIFY('' + @cmpOld + N'', '' + @path + N'', NULL)'',
             @cmpNew = N''JSON_MODIFY('' + @cmpNew + N'', '' + @path + N'', NULL)'';
    FETCH NEXT FROM strip INTO @kind, @name;
  END
  CLOSE strip;
  DEALLOCATE strip;

  DECLARE @sql NVARCHAR(MAX) = CAST(N'''' AS NVARCHAR(MAX)) + N''
CREATE OR ALTER TRIGGER dbo.'' + QUOTENAME(N''trg_'' + @Table + N''_Audit'') + N'' ON '' + @fullName + N''
AFTER INSERT, UPDATE, DELETE AS
BEGIN
  -- Generated by dbo.usp_Audit_CreateTrigger (db/migrations/067). Do not edit by hand.
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM inserted) AND NOT EXISTS (SELECT 1 FROM deleted) RETURN;
  DECLARE @uid   NVARCHAR(100) = CAST(SESSION_CONTEXT(N''''UserId'''')    AS NVARCHAR(100)),
          @email NVARCHAR(256) = CAST(SESSION_CONTEXT(N''''UserEmail'''') AS NVARCHAR(256)),
          @ip    NVARCHAR(45)  = CAST(SESSION_CONTEXT(N''''Ip'''')        AS NVARCHAR(45)),
          @ua    NVARCHAR(400) = CAST(SESSION_CONTEXT(N''''UserAgent'''') AS NVARCHAR(400)),
          @rid   NVARCHAR(64)  = CAST(SESSION_CONTEXT(N''''RequestId'''') AS NVARCHAR(64));
  WITH raw AS (
    SELECT '' + @recordId + N'' AS RecordId,
           CASE WHEN d.'' + @firstKey + N'' IS NULL THEN ''''I'''' WHEN i.'' + @firstKey + N'' IS NULL THEN ''''D'''' ELSE ''''U'''' END AS Action,
           CASE WHEN d.'' + @firstKey + N'' IS NULL THEN NULL
                ELSE (SELECT d.* FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) END AS RawOld,
           CASE WHEN i.'' + @firstKey + N'' IS NULL THEN NULL
                ELSE (SELECT i.* FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) END AS RawNew
    FROM inserted i
    FULL OUTER JOIN deleted d ON '' + @join + N''
  )
  INSERT dbo.AuditLog (TableName, RecordId, Action, OldValues, NewValues, UserId, UserEmail, IpAddress, UserAgent, RequestId)
  SELECT N'' + QUOTENAME(@Table, '''''''') + N'', RecordId, Action, '' + @storedOld + N'', '' + @storedNew + N'', @uid, @email, @ip, @ua, @rid
  FROM raw
  -- Binary compare: a case-only edit still counts under the DB''''s case-insensitive collation.
  WHERE Action <> ''''U''''
     OR '' + @cmpOld + N'' COLLATE Latin1_General_BIN2 <> '' + @cmpNew + N'';
END'';
  EXEC sys.sp_executesql @sql;
END
');

-- Production
EXEC dbo.usp_Audit_CreateTrigger @Table = N'CutPlanning',                @KeyColumns = N'Id'; -- replaces 066's hand-written trigger
EXEC dbo.usp_Audit_CreateTrigger @Table = N'BundleGeneration',           @KeyColumns = N'Id';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'BundleGenerationAllocation', @KeyColumns = N'Id';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'SewingCutReport',            @KeyColumns = N'RowId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'CutReport',                  @KeyColumns = N'Id';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'QrCode_Coupon',              @KeyColumns = N'CouponCode';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'ReworkCouponEntry',          @KeyColumns = N'RowId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'ManualCouponCutDetail',      @KeyColumns = N'RowId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'Order_StyleBulletin_Header', @KeyColumns = N'Work_Order';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'StyleBulletin_Attachment',   @KeyColumns = N'Id', @ExcludeColumns = N'FileData';

-- Wages and people
EXEC dbo.usp_Audit_CreateTrigger @Table = N'EmployeeWages',              @KeyColumns = N'WageId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'EmployeeWageRows',           @KeyColumns = N'WageRowId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'DummyEmployee',              @KeyColumns = N'Id';

-- Users and access
EXEC dbo.usp_Audit_CreateTrigger @Table = N'Users',                      @KeyColumns = N'UserId',
     @ExcludeColumns = N'PasswordHash', @IgnoreColumns = N'UpdatedAt,UpdatedBy,LastLoginAt';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'PermissionCards',            @KeyColumns = N'CardId';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'PermissionCardPermissions',  @KeyColumns = N'CardId,Department,PageKey,Operation';
EXEC dbo.usp_Audit_CreateTrigger @Table = N'PermissionCardUsers',        @KeyColumns = N'CardId,UserId';
