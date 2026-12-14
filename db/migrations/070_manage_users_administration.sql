-- Migration 070: "Manage Users" moves to the Administration permission tab.
-- Until now the Manage Users permission was offered under Sewing / Washing /
-- Finishing but never enforced (only administrators could manage users). It is
-- now enforced, under Administration only. Old department grants are removed
-- rather than moved: they never did anything, and moving them would suddenly
-- give real user-management power to whoever happened to hold them.
-- Safe to re-run.
DELETE FROM dbo.PermissionCardPermissions
WHERE PageKey = N'manage-users' AND Department <> N'administration';
