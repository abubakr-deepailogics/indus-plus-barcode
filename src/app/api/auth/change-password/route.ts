import { cookies } from "next/headers";
import { requireSession, AuthError } from "@/lib/require-session";
import { setUserPassword, verifyCurrentPassword } from "@/features/auth/services/users.service";
import { recordAuthEvent } from "@/features/auth/services/auth-events.service";
import { isPasswordStrongEnough, PASSWORD_POLICY_MESSAGE } from "@/lib/password-policy";
import { setPasswordResetResolvedCookie } from "@/lib/session";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export const POST = withRoute(async function POST(request: Request) {
  try {
    const session = await requireSession();

    let body: { currentPassword?: unknown; newPassword?: unknown };
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid request body." }, { status: 400 });
    }

    const { currentPassword, newPassword } = body;
    if (typeof currentPassword !== "string" || typeof newPassword !== "string" || !currentPassword || !newPassword) {
      return Response.json({ error: "Current and new password are required." }, { status: 400 });
    }
    if (!isPasswordStrongEnough(newPassword)) {
      return Response.json({ error: PASSWORD_POLICY_MESSAGE }, { status: 400 });
    }

    const actor = { userId: session.userId, email: session.email };
    const valid = await verifyCurrentPassword(session.userId, currentPassword);
    if (!valid) {
      await recordAuthEvent("PASSWORD_CHANGE_FAILED", {
        recordId: session.userId,
        actor,
        details: { reason: "wrong_current_password" },
      });
      return Response.json({ error: "Current password is incorrect." }, { status: 401 });
    }

    await setUserPassword(session.userId, newPassword, false);
    await recordAuthEvent("PASSWORD_CHANGED", { recordId: session.userId, actor });
    await setPasswordResetResolvedCookie(await cookies(), session, request.url);

    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    logger.error("change-password failed", err);
    return Response.json({ error: "Failed to change password." }, { status: 500 });
  }
});
