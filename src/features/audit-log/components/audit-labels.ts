import type { AuditLogRow } from "../types";

const ACTION_LABELS: Record<string, string> = {
  I: "Created",
  U: "Updated",
  D: "Deleted",
  LOGIN: "Signed in",
  LOGIN_FAILED: "Sign-in failed",
  LOGOUT: "Signed out",
  PASSWORD_CHANGED: "Password changed",
  PASSWORD_CHANGE_FAILED: "Password change failed",
  PASSWORD_RESET: "Password reset by admin",
};

export const ACTION_OPTIONS = Object.keys(ACTION_LABELS);

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function actionTone(action: string): string {
  if (action === "D" || action.endsWith("FAILED")) return "border-rose-200 bg-rose-50 text-rose-700";
  if (action === "I") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (action === "U") return "border-indigo-200 bg-indigo-50 text-indigo-700";
  return "border-slate-200 bg-slate-50 text-slate-700";
}

/**
 * Who made the change. No request id = outside the app (SSMS, scripts). A
 * request id but no user = the app, with nobody signed in.
 */
export function changedByLabel(row: Pick<AuditLogRow, "userEmail" | "tableName" | "requestId" | "dbLogin">): { text: string; outside: boolean } {
  if (row.userEmail) return { text: row.userEmail, outside: false };
  if (row.tableName === "Auth") return { text: "Anonymous", outside: false };
  if (row.requestId) return { text: "App (not signed in)", outside: false };
  return { text: `Outside the app (${row.dbLogin})`, outside: true };
}
