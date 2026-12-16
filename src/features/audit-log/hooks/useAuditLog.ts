"use client";

import { useEffect, useState } from "react";
import { reportClientError } from "@/lib/logger/client";
import type { AuditLogFilters, AuditLogPage } from "../types";
import { fetchAuditedTables, fetchAuditLog } from "../services/audit-log-client.service";

type Loaded = { key: string; data: AuditLogPage | null; error: string | null };

/**
 * One numbered page of the audit log for the given filters. New filters go back
 * to page 1. Each new request aborts the previous one, and a result is only
 * shown for the request it belongs to, so a slow older response never
 * overwrites newer results. "Loading" is derived: the shown result is stale.
 */
export function useAuditLog(filters: AuditLogFilters) {
  const filtersKey = JSON.stringify(filters);
  // The page belongs to a filter set: different filters -> page 1, no effect needed.
  const [pageState, setPageState] = useState({ filtersKey, page: 1 });
  const requestedPage = pageState.filtersKey === filtersKey ? pageState.page : 1;
  const [reloadCount, setReloadCount] = useState(0);
  const requestKey = `${filtersKey}#${requestedPage}#${reloadCount}`;
  const [loaded, setLoaded] = useState<Loaded>({ key: "", data: null, error: null });
  const [tables, setTables] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAuditLog(JSON.parse(filtersKey) as AuditLogFilters, requestedPage, controller.signal)
      .then((data) => setLoaded({ key: requestKey, data, error: null }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoaded({ key: requestKey, data: null, error: err instanceof Error ? err.message : "Failed to load the audit log." });
      });
    return () => controller.abort();
  }, [filtersKey, requestedPage, requestKey]);

  useEffect(() => {
    fetchAuditedTables()
      .then(setTables)
      .catch((err) => reportClientError("Audit log: failed to load table list", err));
  }, []);

  const loading = loaded.key !== requestKey;
  // Keep showing the previous page's rows and numbers while the next one loads.
  const data = loaded.data;

  return {
    rows: data?.rows ?? [],
    page: data?.page ?? requestedPage,
    requestedPage,
    pageSize: data?.pageSize ?? 0,
    total: data?.total ?? 0,
    totalPages: data?.totalPages ?? 1,
    loading,
    error: loading ? null : loaded.error,
    tables,
    goToPage: (page: number) => setPageState({ filtersKey, page: Math.max(1, Math.floor(page)) }),
    reload: () => setReloadCount((n) => n + 1),
  };
}
