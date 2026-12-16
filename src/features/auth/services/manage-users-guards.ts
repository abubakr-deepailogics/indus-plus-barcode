import { permissionKey } from "../permissions-schema";
import type { UserPermission } from "../types";

// Rules for people who manage users through the "Manage Users" permission
// without being administrators. Administrators pass every check. The point:
// a manager can look after other accounts, but can never raise their own
// access or take over an administrator account. Each function returns an
// error message for a 403, or null when allowed.

type Actor = { userId: number; isAdmin: boolean };
type CardState = { permissions: UserPermission[]; userIds: number[] };

/** Setting or changing the Administrator flag on any account. */
export function checkGrantAdmin(actor: Actor, changesAdmin: boolean): string | null {
  if (actor.isAdmin || !changesAdmin) return null;
  return "Only administrators can change administrator access.";
}

/** Editing, enabling/disabling, resetting the password of, or deleting another account. */
export function checkManageUser(actor: Actor, target: { userId: number; isAdmin: boolean }): string | null {
  if (actor.isAdmin || !target.isAdmin) return null;
  return "Only administrators can change administrator accounts.";
}

/**
 * Creating (before = null), editing, or deleting (after = null) a permission
 * card. A manager can't change a card they hold or put themselves on one, and
 * can only add permissions they hold themselves.
 */
export function checkCardChange(
  actor: Actor,
  actorPermissions: UserPermission[],
  before: CardState | null,
  after: CardState | null,
): string | null {
  if (actor.isAdmin) return null;
  if (before?.userIds.includes(actor.userId) || after?.userIds.includes(actor.userId)) {
    return "You can't change a permission card you hold, or assign one to yourself.";
  }
  const held = new Set(actorPermissions.map((p) => permissionKey(p.department, p.pageKey, p.operation)));
  const existing = new Set((before?.permissions ?? []).map((p) => permissionKey(p.department, p.pageKey, p.operation)));
  const added = (after?.permissions ?? []).filter((p) => !existing.has(permissionKey(p.department, p.pageKey, p.operation)));
  if (added.some((p) => !held.has(permissionKey(p.department, p.pageKey, p.operation)))) {
    return "You can only grant permissions you have yourself.";
  }
  return null;
}

// ponytail self-check (not auto-run). Verify with:
//   npx tsx -e "import('./src/features/auth/services/manage-users-guards').then(m => m.demo())"
export function demo() {
  const admin = { userId: 1, isAdmin: true };
  const mgr = { userId: 2, isAdmin: false };
  const p = (pageKey: UserPermission["pageKey"], operation: UserPermission["operation"] = "read", department: UserPermission["department"] = "sewing"): UserPermission => ({ department, pageKey, operation });
  const mgrHas = [p("manage-users", "update", "administration"), p("coupon-scanning")];

  console.assert(checkGrantAdmin(admin, true) === null && checkGrantAdmin(mgr, false) === null && checkGrantAdmin(mgr, true) !== null, "only admins grant admin");
  console.assert(checkManageUser(mgr, { userId: 5, isAdmin: false }) === null && checkManageUser(mgr, { userId: 1, isAdmin: true }) !== null, "managers can't touch admins");
  console.assert(checkManageUser(admin, { userId: 9, isAdmin: true }) === null, "admins can manage admins");

  console.assert(checkCardChange(mgr, mgrHas, null, { permissions: [p("coupon-scanning")], userIds: [5] }) === null, "create: grant something held, to others");
  console.assert(checkCardChange(mgr, mgrHas, null, { permissions: [p("coupon-scanning")], userIds: [2] }) !== null, "create: can't put yourself on it");
  console.assert(checkCardChange(mgr, mgrHas, null, { permissions: [p("audit-log", "read", "administration")], userIds: [5] }) !== null, "create: can't grant what you don't hold");
  const card = { permissions: [p("cut-report", "read", "planning")], userIds: [5] }; // set by an admin
  console.assert(checkCardChange(mgr, mgrHas, card, { ...card, userIds: [5, 6] }) === null, "edit: keeping permissions you don't hold is fine");
  console.assert(checkCardChange(mgr, mgrHas, card, { ...card, permissions: [] }) === null, "edit: removing permissions is fine");
  console.assert(checkCardChange(mgr, mgrHas, { ...card, userIds: [2, 5] }, { ...card, userIds: [5] }) !== null, "edit: can't change a card you hold");
  console.assert(checkCardChange(mgr, mgrHas, card, null) === null && checkCardChange(mgr, mgrHas, { ...card, userIds: [2] }, null) !== null, "delete: not a card you hold");
  console.assert(checkCardChange(admin, [], { ...card, userIds: [1] }, { permissions: [p("audit-log", "read", "administration")], userIds: [1] }) === null, "admins: no limits");
  // eslint-disable-next-line no-console -- self-check demo output
  console.log("manage-users-guards demo OK");
}
