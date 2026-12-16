-- Migration 069: "administration" permission department.
-- App-wide pages that belong to no production department (the Audit Log) are
-- granted under this department in permission cards. See
-- src/features/auth/permissions-schema.ts (ADMINISTRATION_PAGE_KEYS).
-- Safe to re-run: the constraint is dropped and re-added.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_PermissionCardPermissions_Department')
  ALTER TABLE dbo.PermissionCardPermissions DROP CONSTRAINT CK_PermissionCardPermissions_Department;

EXEC(N'ALTER TABLE dbo.PermissionCardPermissions ADD CONSTRAINT CK_PermissionCardPermissions_Department
  CHECK (Department IN (''sewing'', ''washing'', ''finishing'', ''planning'', ''administration''));');
