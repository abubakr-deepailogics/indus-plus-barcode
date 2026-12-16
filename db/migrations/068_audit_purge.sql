-- Migration 068: Audit log retention.
-- dbo.usp_Audit_Purge deletes dbo.AuditLog rows older than @KeepMonths, in
-- small batches (each its own short transaction, so the table stays usable).
-- The app runs it nightly (src/features/audit-log/services/audit-maintenance.service.ts,
-- AUDIT_RETENTION_MONTHS, default 24).
--
-- EXECUTE AS OWNER: once the app has its own restricted login (DENY DELETE on
-- dbo.AuditLog), grant it EXECUTE on this procedure only. Deleting audit rows
-- is then possible only through here, and never for the last 12 months.
-- Safe to re-run: CREATE OR ALTER.
EXEC(N'
CREATE OR ALTER PROCEDURE dbo.usp_Audit_Purge
  @KeepMonths INT = 24,
  @BatchSize  INT = 10000
WITH EXECUTE AS OWNER
AS
BEGIN
  SET NOCOUNT ON;
  IF @KeepMonths IS NULL OR @KeepMonths < 12
    THROW 50010, ''usp_Audit_Purge: the audit log must keep at least 12 months.'', 1;
  IF @BatchSize IS NULL OR @BatchSize < 1 OR @BatchSize > 50000 SET @BatchSize = 10000;

  DECLARE @cutoff DATETIME2(3) = DATEADD(month, -@KeepMonths, SYSUTCDATETIME());
  DECLARE @deleted BIGINT = 0, @batch INT = 1;
  WHILE @batch > 0
  BEGIN
    DELETE TOP (@BatchSize) FROM dbo.AuditLog WHERE ChangedAt < @cutoff;
    SET @batch = @@ROWCOUNT;
    SET @deleted += @batch;
  END
  SELECT @deleted AS Deleted, @cutoff AS Cutoff;
END
');
