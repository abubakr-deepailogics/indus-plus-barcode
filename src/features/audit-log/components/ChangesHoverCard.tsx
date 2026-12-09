"use client";

import { useRef, useState } from "react";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { fetchAuditEntry } from "../services/audit-log-client.service";
import type { AuditLogEntry, AuditLogRow } from "../types";
import { actionLabel } from "./audit-labels";
import { ChangePreview } from "./ChangePreview";
import { ChangesTable } from "./ChangesTable";

type Loaded = { entry: AuditLogEntry | null; error: string | null };

/**
 * The Changes cell. Hovering it (or focusing it) shows every change of that
 * entry, without opening the detail dialog. The full entry is fetched the
 * first time the card opens and kept for the rest of the page; a failed fetch
 * is retried on the next hover.
 */
export function ChangesHoverCard({ row }: { row: AuditLogRow }) {
  const [loaded, setLoaded] = useState<Loaded>({ entry: null, error: null });
  const requested = useRef(false);

  const load = () => {
    if (requested.current) return;
    requested.current = true;
    fetchAuditEntry(row.auditId)
      .then((entry) => setLoaded({ entry, error: null }))
      .catch((err) => {
        requested.current = false;
        setLoaded({ entry: null, error: err instanceof Error ? err.message : "Failed to load the changes." });
      });
  };

  return (
    <HoverCard onOpenChange={(open) => open && load()}>
      <HoverCardTrigger
        delay={300}
        closeDelay={150}
        render={<div tabIndex={0} className="-mx-1 cursor-help rounded-md px-1 outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-indigo-300" />}
      >
        <ChangePreview row={row} />
      </HoverCardTrigger>
      <HoverCardContent className="max-h-96 w-[30rem] max-w-[90vw] overflow-y-auto">
        <p className="mb-2 text-[11px] font-semibold text-slate-500">
          {actionLabel(row.action)} · {row.tableName} · record {row.recordId}
        </p>
        {loaded.entry ? (
          <ChangesTable entry={loaded.entry} />
        ) : loaded.error ? (
          <p className="text-xs text-rose-700">{loaded.error}</p>
        ) : (
          <p className="text-xs text-slate-500">Loading…</p>
        )}
      </HoverCardContent>
    </HoverCard>
  );
}
