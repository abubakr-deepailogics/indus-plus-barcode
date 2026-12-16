-- Migration 071: Explicitly protect a wage batch from deletion.
-- Safe to re-run. Existing wages remain unlocked to preserve current behavior.
IF COL_LENGTH(N'dbo.EmployeeWages', N'IsLocked') IS NULL
BEGIN
  ALTER TABLE dbo.EmployeeWages
    ADD IsLocked BIT NOT NULL
      CONSTRAINT DF_EmployeeWages_IsLocked DEFAULT (0);
END;
