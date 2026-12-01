-- Migration 064: Permission cards become the only source of access.
-- Individual (per-user) grants are no longer read by the app. So nobody loses
-- access, every non-admin user's individual grants that their cards don't
-- already cover are moved onto a personal card ("Individual - <email>")
-- assigned to them, where admins can see and edit them like any other card.
-- dbo.UserPermissions rows are left in place (unused) rather than deleted.
-- Safe to re-run: covered grants and existing cards are skipped.

SELECT p.UserId, p.Department, p.PageKey, p.Operation,
       LEFT(N'Individual - ' + u.Email, 100) AS CardName
INTO #Uncovered
FROM dbo.UserPermissions p
INNER JOIN dbo.Users u ON u.UserId = p.UserId AND u.IsAdmin = 0
WHERE p.Operation IN ('create', 'read', 'update', 'delete')
  AND NOT EXISTS (
    SELECT 1
    FROM dbo.PermissionCardPermissions cp
    INNER JOIN dbo.PermissionCardUsers cu ON cu.CardId = cp.CardId
    WHERE cu.UserId = p.UserId
      AND cp.Department = p.Department
      AND cp.PageKey = p.PageKey
      AND cp.Operation = p.Operation
  );

INSERT INTO dbo.PermissionCards (Name, Description, CreatedBy)
SELECT DISTINCT x.CardName, N'Converted from this user''s individual permissions.', N'migration-064'
FROM #Uncovered x
WHERE NOT EXISTS (SELECT 1 FROM dbo.PermissionCards c WHERE c.Name = x.CardName);

INSERT INTO dbo.PermissionCardPermissions (CardId, Department, PageKey, Operation)
SELECT DISTINCT c.CardId, x.Department, x.PageKey, x.Operation
FROM #Uncovered x
INNER JOIN dbo.PermissionCards c ON c.Name = x.CardName
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.PermissionCardPermissions cp
  WHERE cp.CardId = c.CardId AND cp.Department = x.Department
    AND cp.PageKey = x.PageKey AND cp.Operation = x.Operation
);

INSERT INTO dbo.PermissionCardUsers (CardId, UserId)
SELECT DISTINCT c.CardId, x.UserId
FROM #Uncovered x
INNER JOIN dbo.PermissionCards c ON c.Name = x.CardName
WHERE NOT EXISTS (
  SELECT 1 FROM dbo.PermissionCardUsers cu WHERE cu.CardId = c.CardId AND cu.UserId = x.UserId
);

DROP TABLE #Uncovered;
