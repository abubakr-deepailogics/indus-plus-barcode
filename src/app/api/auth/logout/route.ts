import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { recordAuthEvent } from "@/features/auth/services/auth-events.service";
import { withRoute } from "@/lib/logger/with-route";

export const dynamic = "force-dynamic";

export const POST = withRoute(async function POST() {
  const store = await cookies();
  // Signature check only (no DB lookup): enough to say who signed out.
  const session = verifySessionToken(store.get(SESSION_COOKIE_NAME)?.value);
  store.delete(SESSION_COOKIE_NAME);
  if (session) {
    await recordAuthEvent("LOGOUT", {
      recordId: session.userId,
      actor: { userId: session.userId, email: session.email },
    });
  }
  return Response.json({ ok: true });
});
