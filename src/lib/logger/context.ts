import { AsyncLocalStorage } from "node:async_hooks";

// Who/what the current request is. Set by withRoute (and getSession for the
// user), read by the logger so every error carries its requestId and user
// without passing anything around.
export type RequestContext = {
  requestId: string;
  method: string;
  path: string;
  ip?: string;
  userAgent?: string;
  userId?: number;
  userEmail?: string;
};

// On globalThis so dev HMR re-evaluating this module doesn't split the store.
const STORE_KEY = Symbol.for("indus.logger.requestContext");
const globalStore = globalThis as unknown as Record<symbol, AsyncLocalStorage<RequestContext> | undefined>;
const storage = (globalStore[STORE_KEY] ??= new AsyncLocalStorage<RequestContext>());

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Attributes the current request to a user (called from getSession). */
export function setRequestUser(user: { userId: number; email: string }): void {
  const ctx = storage.getStore();
  if (!ctx) return;
  ctx.userId = user.userId;
  ctx.userEmail = user.email;
}
