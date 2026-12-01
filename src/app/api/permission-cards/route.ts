import { requireAdminSession, AuthError } from "@/lib/require-session";
import {
  createPermissionCard,
  listPermissionCards,
  parsePermissionCardInput,
  PermissionCardInputError,
} from "@/features/auth/services/permission-cards.service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdminSession();
    return Response.json(await listPermissionCards());
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    console.error("list permission cards failed", err);
    return Response.json({ error: "Failed to load permission cards." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireAdminSession();
    const body = await request.json().catch(() => null);
    const input = parsePermissionCardInput(body);
    const id = await createPermissionCard(input, session.email);
    return Response.json({ id }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    if (err instanceof PermissionCardInputError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    console.error("create permission card failed", err);
    return Response.json({ error: "Failed to create permission card." }, { status: 500 });
  }
}
