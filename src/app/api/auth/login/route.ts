import { cookies } from "next/headers";
import { verifyCredentials } from "@/features/auth/services/users.service";
import { recordAuthEvent } from "@/features/auth/services/auth-events.service";
import { setRequestUser } from "@/lib/logger/context";
import { createSessionToken, setSessionCookie } from "@/lib/session";
import { withRoute } from "@/lib/logger/with-route";

export const dynamic = "force-dynamic";

export const POST = withRoute(async function POST(request: Request) {
  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const email = body.email?.trim();
  const password = body.password;
  if (!email || !password) {
    return Response.json({ error: "Email and password are required." }, { status: 400 });
  }

  const result = await verifyCredentials(email, password);
  if (!result.ok) {
    // The reason goes to the audit log only; the client gets one generic message.
    await recordAuthEvent("LOGIN_FAILED", {
      recordId: email.toLowerCase(),
      actor: null,
      details: { reason: result.reason, userId: result.userId ?? null },
    });
    return Response.json({ error: "Invalid email or password." }, { status: 401 });
  }
  setRequestUser({ userId: result.user.id, email: result.user.email });
  await recordAuthEvent("LOGIN", {
    recordId: result.user.id,
    actor: { userId: result.user.id, email: result.user.email },
    details: result.mustResetPassword ? { mustResetPassword: true } : undefined,
  });

  const token = createSessionToken({
    userId: result.user.id,
    email: result.user.email,
    displayName: result.user.displayName,
    isAdmin: result.user.isAdmin,
    mustResetPassword: result.mustResetPassword,
  });

  const store = await cookies();
  await setSessionCookie(store, token, request.url);

  return Response.json({ user: result.user, mustResetPassword: result.mustResetPassword });
});
