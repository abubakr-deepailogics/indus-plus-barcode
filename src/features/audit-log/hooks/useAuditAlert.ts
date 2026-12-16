"use client";

import { useCallback, useEffect, useState } from "react";
import type { AuditAlert } from "../types";
import { fetchAuditAlert } from "../services/audit-log-client.service";

// "Seen up to" marker: the newest outside-the-app change this browser has
// acknowledged. Per browser (a viewer convenience), so it never hides changes
// from other admins. The event keeps the nav badge and the page banner in step.
const SEEN_KEY = "auditLog.outsideApp.seenThrough";
const SEEN_EVENT = "audit-alert-seen";

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(SEEN_KEY);
  } catch {
    return null; // storage blocked (private mode): the alert just shows again
  }
}

/**
 * Row changes made outside the app in the last 7 days that this browser
 * hasn't marked as seen, for the admin badge and banner. Failures are silent:
 * before migrations 065+ the endpoint answers 503, and a badge must not raise
 * errors on every page; the Audit Log page shows real errors itself.
 */
export function useAuditAlert(enabled: boolean): { alert: AuditAlert | null; markSeen: () => void } {
  const [alert, setAlert] = useState<AuditAlert | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const onSeen = () => setVersion((v) => v + 1);
    window.addEventListener(SEEN_EVENT, onSeen);
    return () => window.removeEventListener(SEEN_EVENT, onSeen);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchAuditAlert(readSeen())
      .then((result) => {
        if (!cancelled) setAlert(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);

  const markSeen = useCallback(() => {
    if (!alert?.latestAuditId) return;
    try {
      window.localStorage.setItem(SEEN_KEY, alert.latestAuditId);
    } catch {
      // storage blocked: hide it for this page view only
    }
    setAlert({ ...alert, outsideAppChanges: 0 });
    window.dispatchEvent(new Event(SEEN_EVENT));
  }, [alert]);

  return { alert: enabled ? alert : null, markSeen };
}
