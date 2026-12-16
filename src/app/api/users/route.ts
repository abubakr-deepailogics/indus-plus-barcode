import { requirePermission, AuthError } from "@/lib/require-session";
import { checkGrantAdmin } from "@/features/auth/services/manage-users-guards";
import { createUser, listUsers } from "@/features/auth/services/users.service";
import { isPasswordStrongEnough, PASSWORD_POLICY_MESSAGE } from "@/lib/password-policy";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export const GET = withRoute(async function GET() {
  try {
    await requirePermission("administration", "manage-users", "read");
    const users = await listUsers();
    return Response.json(users);
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    logger.error("list users failed", err);
    return Response.json({ error: "Failed to load users." }, { status: 500 });
  }
});

export const POST = withRoute(async function POST(request: Request) {
  try {
    const session = await requirePermission("administration", "manage-users", "create");

    let body: { email?: string; displayName?: string; password?: string; isAdmin?: boolean };
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid request body." }, { status: 400 });
    }

    const { email, displayName, password, isAdmin } = body;
    const denied = checkGrantAdmin(session, !!isAdmin);
    if (denied) return Response.json({ error: denied }, { status: 403 });
    if (!email || !displayName || !password) {
      return Response.json({ error: "Email, display name, and password are required." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: "Invalid email address." }, { status: 400 });
    }
    if (!isPasswordStrongEnough(password)) {
      return Response.json(
        { error: PASSWORD_POLICY_MESSAGE },
        { status: 400 },
      );
    }

    const user = await createUser(
      { email, displayName, password, isAdmin: !!isAdmin },
      session.email,
    );
    return Response.json(user, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof Error && /already exists/i.test(err.message)) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    logger.error("create user failed", err);
    return Response.json({ error: "Failed to create user." }, { status: 500 });
  }
});
