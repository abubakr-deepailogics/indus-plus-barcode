import { requirePermission, AuthError } from "@/lib/require-session";
import { findUserById, setUserPassword } from "@/features/auth/services/users.service";
import { checkManageUser } from "@/features/auth/services/manage-users-guards";
import { recordAuthEvent } from "@/features/auth/services/auth-events.service";
import { isPasswordStrongEnough, PASSWORD_POLICY_MESSAGE } from "@/lib/password-policy";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

// An admin or user manager sets another user's password. The user must then keep or change it on
// their next sign-in. Admins change their own password via
// /api/auth/change-password, which requires the current password.
export const POST = withRoute(async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const session = await requirePermission("administration", "manage-users", "update");
    const { userId: userIdStr } = await params;
    const userId = parseInt(userIdStr, 10);
    if (isNaN(userId)) {
      return Response.json({ error: "Invalid user id." }, { status: 400 });
    }
    if (userId === session.userId) {
      return Response.json(
        { error: "Use change password to update your own password." },
        { status: 400 },
      );
    }

    let body: { password?: unknown };
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid request body." }, { status: 400 });
    }

    const password = typeof body.password === "string" ? body.password : "";
    if (!password) {
      return Response.json({ error: "New password is required." }, { status: 400 });
    }
    if (!isPasswordStrongEnough(password)) {
      return Response.json({ error: PASSWORD_POLICY_MESSAGE }, { status: 400 });
    }

    const target = await findUserById(userId);
    if (!target) {
      return Response.json({ error: "User not found." }, { status: 404 });
    }
    // A manager resetting an admin's password could then sign in as that admin.
    const denied = checkManageUser(session, { userId, isAdmin: target.IsAdmin });
    if (denied) return Response.json({ error: denied }, { status: 403 });

    const updated = await setUserPassword(userId, password, true);
    if (!updated) {
      return Response.json({ error: "User not found." }, { status: 404 });
    }
    // Record = the user whose password was reset; actor = the admin.
    await recordAuthEvent("PASSWORD_RESET", {
      recordId: userId,
      actor: { userId: session.userId, email: session.email },
    });
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    logger.error("reset password failed", err);
    return Response.json({ error: "Failed to reset password." }, { status: 500 });
  }
});
