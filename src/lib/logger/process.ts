import { logger } from "./index";

// Node-only: installed from instrumentation.ts register() via dynamic import,
// so `process.on` never appears in code Next also compiles for Edge.
const PROCESS_HANDLERS = Symbol.for("indus.logger.processHandlers");

export function registerProcessHandlers(): void {
  const g = globalThis as unknown as Record<symbol, boolean | undefined>;
  if (g[PROCESS_HANDLERS]) return;
  g[PROCESS_HANDLERS] = true;

  process.on("unhandledRejection", (reason) => logger.error("Unhandled promise rejection", { err: reason }));
  // The *Monitor* variant observes without changing Node's crash behavior.
  process.on("uncaughtExceptionMonitor", (err, origin) => logger.error("Uncaught exception", { err, origin }));
}
