"use client";

import { useCallback, useEffect, useState } from "react";
import type { PermissionCard, PermissionCardInput } from "@/features/auth/types";
import {
  createPermissionCardRequest,
  deletePermissionCardRequest,
  fetchPermissionCards,
  updatePermissionCardRequest,
} from "@/features/auth/services/permission-cards-client.service";

/**
 * Permission cards for Manage Users. Writes update the list immediately and
 * then re-fetch, so it always ends up mirroring the server.
 */
export function usePermissionCards(enabled: boolean) {
  const [cards, setCards] = useState<PermissionCard[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // Derived instead of stored: loading until the current version's fetch
  // settles, which also covers `enabled` flipping on after auth resolves.
  const [settledVersion, setSettledVersion] = useState<number | null>(null);
  const loading = enabled && settledVersion !== version;

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    fetchPermissionCards()
      .then((next) => {
        if (!current) return;
        setCards(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (current) setError(err instanceof Error ? err.message : "Failed to load permission cards.");
      })
      .finally(() => {
        if (current) setSettledVersion(version);
      });
    return () => {
      current = false;
    };
  }, [enabled, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  const saveCard = useCallback(
    async (id: number | null, input: PermissionCardInput) => {
      if (id === null) {
        await createPermissionCardRequest(input);
      } else {
        await updatePermissionCardRequest(id, input);
        // Reflect the saved state immediately (no flicker back to the old
        // value while the resync below is in flight). A user holds one card
        // at most, so this card's members leave every other card (as the
        // server does).
        const members = new Set(input.userIds);
        setCards((prev) =>
          prev.map((c) =>
            c.id === id
              ? { ...c, ...input }
              : { ...c, userIds: c.userIds.filter((userId) => !members.has(userId)) },
          ),
        );
      }
      reload();
    },
    [reload],
  );

  const deleteCard = useCallback(
    async (id: number) => {
      await deletePermissionCardRequest(id);
      setCards((prev) => prev.filter((c) => c.id !== id));
      reload();
    },
    [reload],
  );

  return { cards, loading, error, reload, saveCard, deleteCard };
}
