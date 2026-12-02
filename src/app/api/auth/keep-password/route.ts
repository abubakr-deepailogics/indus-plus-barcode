import { cookies } from "next/headers";
import { requireSession, AuthError } from "@/lib/require-session";
import { clearMustResetPassword } from "@/features/auth/services/users.service";
import { setPasswordResetResolvedCookie } from "@/lib/session";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

// After an admin-set password, the user may choose to keep it. They just
// signed in with it, so no re-verification is needed — only clear the flag.
export const POST = withRoute(async function POST(request: Request) {
  try {
    const session = await requireSession();
    if (session.mustResetPassword) {
      await clearMustResetPassword(session.userId);
      await setPasswordResetResolvedCookie(await cookies(), session, request.url);
    }
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    logger.error("keep-password failed", err);
    return Response.json({ error: "Failed to keep password." }, { status: 500 });
  }
});
