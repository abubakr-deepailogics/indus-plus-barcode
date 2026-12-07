"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { reportClientError } from "@/lib/logger/client";
import type { AuditLogFilters, AuditLogRow } from "../types";
import { fetchAuditedTables, fetchAuditLog } from "../services/audit-log-client.service";

type LoadedPage = {
  key: string; // which filters + reload this result belongs to
  rows: AuditLogRow[];
  nextBefore: string | null;
  error: string | null;
};

/**
 * Loads the audit log for the given filters, newest first, one page at a time.
 * Each new filter set aborts the previous request, and a result is only shown
 * for the request it belongs to, so a slow older response never overwrites
 * newer results. "Loading" is derived: the shown result is for older filters.
 */
export function useAuditLog(filters: AuditLogFilters) {
  const filtersKey = JSON.stringify(filters);
  const [reloadCount, setReloadCount] = useState(0);
  const requestKey = `${filtersKey}#${reloadCount}`;
  const [page, setPage] = useState<LoadedPage>({ key: "", rows: [], nextBefore: null, error: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [tables, setTables] = useState<string[]>([]);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    fetchAuditLog(JSON.parse(filtersKey) as AuditLogFilters, null, controller.signal)
      .then((result) => setPage({ key: requestKey, rows: result.rows, nextBefore: result.nextBefore, error: null }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setPage({ key: requestKey, rows: [], nextBefore: null, error: err instanceof Error ? err.message : "Failed to load the audit log." });
      });
    return () => controller.abort();
  }, [filtersKey, requestKey]);

  useEffect(() => {
    fetchAuditedTables()
      .then(setTables)
      .catch((err) => reportClientError("Audit log: failed to load table list", err));
  }, []);

  const loading = page.key !== requestKey;

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !page.nextBefore) return;
    const controller = controllerRef.current;
    const key = page.key;
    setLoadingMore(true);
    try {
      const result = await fetchAuditLog(JSON.parse(filtersKey) as AuditLogFilters, page.nextBefore, controller?.signal);
      setPage((prev) => (prev.key === key ? { ...prev, rows: [...prev.rows, ...result.rows], nextBefore: result.nextBefore } : prev));
    } catch (err) {
      if (controller?.signal.aborted) return;
      setPage((prev) => (prev.key === key ? { ...prev, error: err instanceof Error ? err.message : "Failed to load older entries." } : prev));
    } finally {
      setLoadingMore(false);
    }
  }, [filtersKey, loading, loadingMore, page.key, page.nextBefore]);

  return {
    rows: page.rows,
    nextBefore: loading ? null : page.nextBefore,
    loading,
    loadingMore,
    error: loading ? null : page.error,
    tables,
    reload: () => setReloadCount((n) => n + 1),
    loadMore,
  };
}
