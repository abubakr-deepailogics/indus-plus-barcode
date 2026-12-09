import type { AuditAlert, AuditLogEntry, AuditLogFilters, AuditLogPage } from "../types";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "Request failed.");
  return data as T;
}

export async function fetchAuditLog(filters: AuditLogFilters, before: string | null, signal?: AbortSignal): Promise<AuditLogPage> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === "" || value === false) continue;
    params.set(key, value === true ? "1" : String(value));
  }
  if (before) params.set("before", before);
  const res = await fetch(`/api/audit-log?${params}`, { cache: "no-store", signal });
  return parseJsonOrThrow(res);
}

export async function fetchAuditEntry(auditId: string, signal?: AbortSignal): Promise<AuditLogEntry> {
  const res = await fetch(`/api/audit-log/${encodeURIComponent(auditId)}`, { cache: "no-store", signal });
  return parseJsonOrThrow(res);
}

export async function fetchAuditedTables(): Promise<string[]> {
  const res = await fetch("/api/audit-log/tables", { cache: "no-store" });
  return parseJsonOrThrow(res);
}

export async function fetchAuditAlert(after: string | null): Promise<AuditAlert> {
  const query = after ? `?after=${encodeURIComponent(after)}` : "";
  const res = await fetch(`/api/audit-log/alerts${query}`, { cache: "no-store" });
  return parseJsonOrThrow(res);
}
