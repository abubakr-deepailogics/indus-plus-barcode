"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchAuditEntry } from "../services/audit-log-client.service";
import type { AuditLogEntry } from "../types";
import { actionLabel, changedByLabel } from "./audit-labels";

function formatValue(value: unknown) {
  if (value === undefined) return <span className="text-slate-300">—</span>;
  if (value === null) return <span className="italic text-slate-400">empty</span>;
  return <span className="break-all">{typeof value === "object" ? JSON.stringify(value) : String(value)}</span>;
}

/** Loads one entry's payload only when it's opened. */
export function AuditEntryDialog({ auditId, onClose }: { auditId: string | null; onClose: () => void }) {
  // Tagged with the id it belongs to, so a previous entry never shows for a new one.
  const [loaded, setLoaded] = useState<{ id: string; entry: AuditLogEntry | null; error: string | null } | null>(null);

  useEffect(() => {
    if (!auditId) return;
    const controller = new AbortController();
    fetchAuditEntry(auditId, controller.signal)
      .then((entry) => setLoaded({ id: auditId, entry, error: null }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoaded({ id: auditId, entry: null, error: err instanceof Error ? err.message : "Failed to load the entry." });
      });
    return () => controller.abort();
  }, [auditId]);

  const current = loaded && loaded.id === auditId ? loaded : null;
  const entry = current?.entry ?? null;
  const error = current?.error ?? null;

  const isAuthEvent = entry?.tableName === "Auth";
  const isUpdate = entry?.action === "U";

  return (
    <Dialog open={auditId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Audit entry {auditId ? `#${auditId}` : ""}</DialogTitle>
          <DialogDescription>
            {entry ? `${actionLabel(entry.action)} · ${entry.tableName} · record ${entry.recordId}` : error ? "" : "Loading…"}
          </DialogDescription>
        </DialogHeader>

        {error && <p className="text-sm text-rose-700">{error}</p>}

        {entry && (
          <div className="flex flex-col gap-4 text-xs">
            <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-slate-500">When</dt><dd>{format(new Date(entry.changedAt), "dd MMM yyyy HH:mm:ss")}</dd>
              <dt className="text-slate-500">Changed by</dt><dd>{changedByLabel(entry).text}{entry.userId ? ` (user #${entry.userId})` : ""}</dd>
              <dt className="text-slate-500">IP address</dt><dd>{entry.ipAddress ?? "—"}</dd>
              <dt className="text-slate-500">Browser</dt><dd className="break-all">{entry.userAgent ?? "—"}</dd>
              <dt className="text-slate-500">Request id</dt><dd className="font-mono">{entry.requestId ?? "—"}</dd>
              <dt className="text-slate-500">SQL login</dt><dd>{entry.dbLogin}</dd>
            </dl>

            {isUpdate && entry.changes.length === 0 ? (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                A protected column changed (for example a password or a file). Its value is never stored.
              </p>
            ) : entry.changes.length === 0 ? (
              <p className="text-slate-500">No details recorded.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="py-1.5 pr-3 font-semibold">{isAuthEvent ? "Detail" : "Column"}</th>
                    {!isAuthEvent && entry.action !== "I" && <th className="py-1.5 pr-3 font-semibold">Before</th>}
                    {(isAuthEvent || entry.action !== "D") && <th className="py-1.5 font-semibold">{isAuthEvent ? "Value" : "After"}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entry.changes.map((change) => (
                    <tr key={change.column} className="align-top">
                      <td className="py-1.5 pr-3 font-medium text-slate-700">{change.column}</td>
                      {!isAuthEvent && entry.action !== "I" && <td className="py-1.5 pr-3 text-slate-600">{formatValue(change.oldValue)}</td>}
                      {(isAuthEvent || entry.action !== "D") && <td className="py-1.5 text-slate-900">{formatValue(change.newValue)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
