import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/lib/session";
import { withRoute } from "@/lib/logger/with-route";

export const dynamic = "force-dynamic";

export const POST = withRoute(async function POST() {
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
  return Response.json({ ok: true });
});
