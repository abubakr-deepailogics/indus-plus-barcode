export type AuthUser = {
  id: number;
  email: string;
  displayName: string;
  isAdmin: boolean;
  mustResetPassword: boolean;
};

/** Result of a sign-in attempt. The failure reason is for the audit log only; the client always gets one generic message. */
export type CredentialCheck =
  | { ok: true; user: AuthUser; mustResetPassword: boolean }
  | { ok: false; reason: "unknown_user" | "inactive" | "wrong_password"; userId?: number };

/** Sign-in and password events recorded in dbo.AuditLog (TableName 'Auth'). Max 30 chars (AuditLog.Action). */
export type AuthEventAction =
  | "LOGIN"
  | "LOGIN_FAILED"
  | "LOGOUT"
  | "PASSWORD_CHANGED"
  | "PASSWORD_CHANGE_FAILED"
  | "PASSWORD_RESET";

export type ManagedUser = {
  id: number;
  email: string;
  displayName: string;
  isAdmin: boolean;
  isActive: boolean;
  mustResetPassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
};

export type CreateUserInput = {
  email: string;
  displayName: string;
  password: string;
  isAdmin: boolean;
};

export type UpdateUserInput = {
  displayName?: string;
  isAdmin?: boolean;
  isActive?: boolean;
};

export type PasswordFormValues = {
  /** Empty when the form doesn't ask for it (admin setting someone else's). */
  currentPassword: string;
  newPassword: string;
};

export type PageOperation = "create" | "read" | "update" | "delete";

// User access is granted independently for each production department. Keep
// this deliberately separate from the UI's broader DepartmentKey (which also
// contains GDP) because only these three departments have this workflow.
// "administration" holds app-wide pages (the Audit Log) that belong to no department.
export type PermissionDepartment = "sewing" | "washing" | "finishing" | "planning" | "administration";

export type PageKey =
  | "cut-planning"
  | "cut-report"
  | "washing-cut-report"
  | "style-bulletin"
  | "style-bulletin-attachments"
  | "coupon-generation"
  | "coupon-scanning"
  | "coupon-tracing"
  | "coupon-tracing-unscan"
  | "rework-coupon"
  | "reports"
  | "wages"
  | "wage-lock"
  | "manage-users"
  | "audit-log";

export type UserPermission = {
  department: PermissionDepartment;
  pageKey: PageKey;
  operation: PageOperation;
};

/** A named, reusable set of permissions assigned to many users (a role). */
export type PermissionCard = {
  id: number;
  name: string;
  description: string;
  permissions: UserPermission[];
  userIds: number[];
  updatedAt: string;
};

export type PermissionCardInput = {
  name: string;
  description: string;
  permissions: UserPermission[];
  userIds: number[];
};
