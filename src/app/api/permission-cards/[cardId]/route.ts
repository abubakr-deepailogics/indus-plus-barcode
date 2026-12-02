import { requireAdminSession, AuthError } from "@/lib/require-session";
import {
  deletePermissionCard,
  parsePermissionCardInput,
  PermissionCardInputError,
  updatePermissionCard,
} from "@/features/auth/services/permission-cards.service";
import { withRoute } from "@/lib/logger/with-route";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ cardId: string }> };

async function parseCardId(params: Params["params"]): Promise<number | null> {
  const { cardId } = await params;
  const id = Number(cardId);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function errorResponse(err: unknown, action: string): Response {
  if (err instanceof AuthError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof PermissionCardInputError) {
    return Response.json({ error: err.message }, { status: 400 });
  }
  logger.error(`${action} permission card failed`, err);
  return Response.json({ error: `Failed to ${action} permission card.` }, { status: 500 });
}

export const PUT = withRoute(async function PUT(request: Request, { params }: Params) {
  try {
    await requireAdminSession();
    const cardId = await parseCardId(params);
    if (cardId === null) {
      return Response.json({ error: "Invalid card id." }, { status: 400 });
    }
    const body = await request.json().catch(() => null);
    const input = parsePermissionCardInput(body);
    if (!(await updatePermissionCard(cardId, input))) {
      return Response.json({ error: "Permission card not found." }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err, "update");
  }
});

export const DELETE = withRoute(async function DELETE(_request: Request, { params }: Params) {
  try {
    await requireAdminSession();
    const cardId = await parseCardId(params);
    if (cardId === null) {
      return Response.json({ error: "Invalid card id." }, { status: 400 });
    }
    if (!(await deletePermissionCard(cardId))) {
      return Response.json({ error: "Permission card not found." }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (err) {
    return errorResponse(err, "delete");
  }
});
