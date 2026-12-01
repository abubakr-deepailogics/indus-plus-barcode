-- Migration 063: Permission cards (roles).
-- A card is a named set of page permissions that can be assigned to many
-- users. A user's effective access = their own UserPermissions rows + the
-- permissions of every card they're assigned to. Editing a card therefore
-- changes access for everyone assigned to it.
-- Requires 062 (adds 'planning' to the department list).

IF OBJECT_ID('dbo.PermissionCards', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PermissionCards (
    CardId      INT IDENTITY(1,1) PRIMARY KEY,
    Name        NVARCHAR(100) NOT NULL,
    Description NVARCHAR(300) NOT NULL CONSTRAINT DF_PermissionCards_Description DEFAULT N'',
    CreatedBy   NVARCHAR(255) NOT NULL,
    CreatedAt   DATETIME2 NOT NULL CONSTRAINT DF_PermissionCards_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt   DATETIME2 NOT NULL CONSTRAINT DF_PermissionCards_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_PermissionCards_Name UNIQUE (Name)
  );
END;

IF OBJECT_ID('dbo.PermissionCardPermissions', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PermissionCardPermissions (
    CardId     INT           NOT NULL,
    Department NVARCHAR(20)  NOT NULL,
    PageKey    NVARCHAR(100) NOT NULL,
    Operation  NVARCHAR(20)  NOT NULL,
    CONSTRAINT PK_PermissionCardPermissions PRIMARY KEY (CardId, Department, PageKey, Operation),
    CONSTRAINT FK_PermissionCardPermissions_Card FOREIGN KEY (CardId)
      REFERENCES dbo.PermissionCards(CardId) ON DELETE CASCADE,
    CONSTRAINT CK_PermissionCardPermissions_Department
      CHECK (Department IN ('sewing', 'washing', 'finishing', 'planning')),
    CONSTRAINT CK_PermissionCardPermissions_Operation
      CHECK (Operation IN ('create', 'read', 'update', 'delete'))
  );
END;

IF OBJECT_ID('dbo.PermissionCardUsers', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PermissionCardUsers (
    CardId INT NOT NULL,
    UserId INT NOT NULL,
    CONSTRAINT PK_PermissionCardUsers PRIMARY KEY (CardId, UserId),
    CONSTRAINT FK_PermissionCardUsers_Card FOREIGN KEY (CardId)
      REFERENCES dbo.PermissionCards(CardId) ON DELETE CASCADE,
    CONSTRAINT FK_PermissionCardUsers_User FOREIGN KEY (UserId)
      REFERENCES dbo.Users(UserId) ON DELETE CASCADE
  );
  -- Effective-permission lookups go by user.
  CREATE INDEX IX_PermissionCardUsers_UserId ON dbo.PermissionCardUsers (UserId);
END;
