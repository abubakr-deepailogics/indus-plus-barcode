-- Migration 072: Wages is a standalone permission page. Move existing
-- lock/unlock grants from its former nested permission key.
-- Safe to re-run; current UI has no other source for this target key.
UPDATE dbo.PermissionCardPermissions
SET PageKey = N'wages'
WHERE PageKey = N'wage-lock' AND Operation = N'update';
