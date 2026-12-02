/* eslint-disable no-console -- this module IS the console sink. */
import fs from "node:fs";
import path from "node:path";
import { getRequestContext } from "./context";
import { normalizeLogData } from "./sanitize";

// Server-side error log. Server code only (route handlers, services,
// instrumentation) — this uses node:fs. Browser code uses
// `reportClientError` from "@/lib/logger/client".
//
//   logger.error("Cut plan save failed", err);
//   logger.error("Cut plan save failed", { err, workOrder });
//   logger.warn("Snapshot skipped, scan saved anyway", err);
//
// Each record is one JSON line in logs/error-YYYY-MM-DD.log (local date),
// tagged with the current request's requestId and user. Files older than
// RETENTION_DAYS are deleted. If the directory isn't writable, file logging
// switches off and records still go to the console.

type Level = "warn" | "error";

const LOG_DIR = path.join(process.cwd(), "logs");
const RETENTION_DAYS = 30;
const FILE_PATTERN = /^error-(\d{4}-\d{2}-\d{2})\.log$/;
const isProduction = process.env.NODE_ENV === "production";

type FileState = { disabled: boolean; date?: string; stream?: fs.WriteStream };
// globalThis so dev HMR doesn't leak an open file handle per reload.
const STATE_KEY = Symbol.for("indus.logger.errorFile");
const g = globalThis as unknown as Record<symbol, FileState | undefined>;
const file: FileState = (g[STATE_KEY] ??= { disabled: false });

function localDate(d = new Date()): string {
  // Factory-local date, so a day's file matches a shift day.
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function disableFile(err: unknown): void {
  if (file.disabled) return;
  file.disabled = true;
  file.stream?.end();
  file.stream = undefined;
  console.error(`[logger] Cannot write to ${LOG_DIR}; error file logging disabled, console continues.`, err);
}

function pruneOldFiles(): void {
  fs.readdir(LOG_DIR, (readErr, names) => {
    if (readErr) return;
    const cutoff = Date.now() - RETENTION_DAYS * 86_400_000;
    for (const name of names) {
      const match = FILE_PATTERN.exec(name);
      if (match && new Date(`${match[1]}T00:00:00`).getTime() < cutoff) {
        fs.unlink(path.join(LOG_DIR, name), () => {});
      }
    }
  });
}

function writeFile(line: string): void {
  if (file.disabled) return;
  const today = localDate();
  if (file.date !== today) {
    try {
      file.stream?.end();
      fs.mkdirSync(LOG_DIR, { recursive: true });
      file.stream = fs.createWriteStream(path.join(LOG_DIR, `error-${today}.log`), { flags: "a" });
      file.stream.on("error", disableFile);
      file.date = today;
      pruneOldFiles();
    } catch (err) {
      disableFile(err);
      return;
    }
  }
  file.stream?.write(`${line}\n`);
}

function emit(level: Level, msg: string, data?: unknown): void {
  try {
    const ctx = getRequestContext();
    const record = {
      time: new Date().toISOString(),
      level,
      msg,
      ...(ctx && {
        requestId: ctx.requestId,
        method: ctx.method,
        path: ctx.path,
        ...(ctx.userId !== undefined && { userId: ctx.userId, user: ctx.userEmail }),
      }),
      ...normalizeLogData(data),
    };
    const line = JSON.stringify(record);
    // Dev: let the console print the error natively (readable stack).
    if (isProduction) console.error(line);
    else console.error(`[${level}]${ctx ? ` [${ctx.requestId.slice(0, 8)}]` : ""} ${msg}`, data ?? "");
    writeFile(line);
  } catch (err) {
    // Logging must never take a request down with it.
    console.error("[logger] failed to write log record", msg, err);
  }
}

export const logger = {
  error: (msg: string, data?: unknown) => emit("error", msg, data),
  /** Something failed but the request carried on (e.g. a best-effort step). */
  warn: (msg: string, data?: unknown) => emit("warn", msg, data),
};
