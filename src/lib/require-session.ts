import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, verifySessionToken, type SessionPayload } from "@/lib/session";
import { findUserById } from "@/features/auth/services/users.service";
import { getEffectivePermissionsForUser } from "@/features/auth/services/user-permissions.service";
import type { PageKey, PageOperation, PermissionDepartment } from "@/features/auth/types";
import { AuthError } from "@/lib/http-error";
import { setRequestUser } from "@/lib/logger/context";

export { AuthError };

// The session cookie is a signed, stateless token, so a valid signature only
// proves it hasn't been tampered with — not that the account it names still
// exists or is still active. A deleted/disabled user's already-issued cookie
// stays cryptographically valid until it expires (up to 12h), so every call
// re-checks the account against the DB rather than trusting the cookie alone.
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  const session = verifySessionToken(store.get(SESSION_COOKIE_NAME)?.value);
  if (!session) return null;

  const user = await findUserById(session.userId);
  if (!user || !user.IsActive) {
    store.delete(SESSION_COOKIE_NAME);
    return null;
  }
  // Attribute every error logged for the rest of this request to the user.
  setRequestUser({ userId: session.userId, email: session.email });
  return session;
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) {
    throw new AuthError("Not authenticated", 401);
  }
  return session;
}

export async function requireAdminSession(): Promise<SessionPayload> {
  const session = await requireSession();
  if (!session.isAdmin) {
    throw new AuthError("Admin access required", 403);
  }
  return session;
}

/**
 * Server-side permission check: admins always pass; anyone else needs the
 * grant on one of their permission cards. The department is explicit because
 * the server doesn't know which department the user is browsing; pages with a
 * fixed department (e.g. "administration" for the Audit Log) pass it directly.
 */
export async function requirePermission(
  department: PermissionDepartment,
  pageKey: PageKey,
  operation: PageOperation,
): Promise<SessionPayload> {
  const session = await requireSession();
  if (session.isAdmin) return session;
  const permissions = await getEffectivePermissionsForUser(session.userId);
  const granted = permissions.some(
    (p) => p.department === department && p.pageKey === pageKey && p.operation === operation,
  );
  if (!granted) throw new AuthError("You don't have access to this page.", 403);
  return session;
}
