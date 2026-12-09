"use client";

import { useEffect, useState } from "react";
import type { AuditAlert } from "../types";
import { fetchAuditAlert } from "../services/audit-log-client.service";

/**
 * Count of row changes made outside the app in the last 7 days, for the admin
 * badge and banner. Fetched once per mount (`refreshKey` to refetch). Failures
 * are silent: before migrations 065+ the endpoint answers 503, and a badge must
 * not raise errors on every page; the Audit Log page shows real errors itself.
 */
export function useAuditAlert(enabled: boolean, refreshKey = 0): AuditAlert | null {
  const [alert, setAlert] = useState<AuditAlert | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchAuditAlert()
      .then((result) => {
        if (!cancelled) setAlert(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey]);
  return enabled ? alert : null;
}
