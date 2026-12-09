"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchAuditEntry } from "../services/audit-log-client.service";
import type { AuditLogEntry } from "../types";
import { actionLabel, changedByLabel } from "./audit-labels";
import { ChangesTable } from "./ChangesTable";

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

            <ChangesTable entry={entry} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
