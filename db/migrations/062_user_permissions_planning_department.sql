-- Migration 062: Add 'planning' as a permission department and move the
-- Planning pages (Cut Report, Cut Planning) under it.
-- Written so nobody loses access they had before this change:
--   * Cut Report was a Sewing grant -> those grants move to Planning.
--   * Cut Planning had no permission check at all (every signed-in user had
--     full access) -> every existing non-admin user is granted all of its
--     actions; admins can then narrow them from Manage Users.
-- Safe to re-run: every insert skips rows that already exist.

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_UserPermissions_Department')
BEGIN
  ALTER TABLE dbo.UserPermissions DROP CONSTRAINT CK_UserPermissions_Department;
END;

EXEC(N'ALTER TABLE dbo.UserPermissions ADD CONSTRAINT CK_UserPermissions_Department
  CHECK (Department IN (''sewing'', ''washing'', ''finishing'', ''planning''));');

-- Cut Report: Sewing grants -> Planning, then drop the now-unused copies.
EXEC(N'INSERT INTO dbo.UserPermissions (UserId, Department, PageKey, Operation)
  SELECT DISTINCT s.UserId, ''planning'', s.PageKey, s.Operation
  FROM dbo.UserPermissions s
  WHERE s.Department = ''sewing'' AND s.PageKey = ''cut-report''
    AND NOT EXISTS (
      SELECT 1 FROM dbo.UserPermissions p
      WHERE p.UserId = s.UserId AND p.Department = ''planning''
        AND p.PageKey = s.PageKey AND p.Operation = s.Operation
    );');

EXEC(N'DELETE FROM dbo.UserPermissions
  WHERE PageKey = ''cut-report'' AND Department <> ''planning'';');

-- Cut Planning: preserve the existing open access for non-admin users.
EXEC(N'INSERT INTO dbo.UserPermissions (UserId, Department, PageKey, Operation)
  SELECT u.UserId, ''planning'', ''cut-planning'', ops.Operation
  FROM dbo.Users u
  CROSS JOIN (VALUES (''read''), (''create''), (''update''), (''delete'')) AS ops(Operation)
  WHERE u.IsAdmin = 0
    AND NOT EXISTS (
      SELECT 1 FROM dbo.UserPermissions p
      WHERE p.UserId = u.UserId AND p.Department = ''planning''
        AND p.PageKey = ''cut-planning'' AND p.Operation = ops.Operation
    );');
