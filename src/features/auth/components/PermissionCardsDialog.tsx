"use client";

import { useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  IdCard,
  Loader2,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { initialsFor } from "@/features/auth/user-display";
import { LIGHT_OUTLINE_BUTTON } from "@/features/auth/components/dialog-styles";
import {
  PERMISSION_DEPARTMENTS,
  countGrantable,
  toPermissionKeys,
} from "@/features/auth/permissions-schema";
import type { ManagedUser, PermissionCard } from "@/features/auth/types";

const MAX_AVATARS = 4;

/**
 * The card list, opened from a user's Permissions button. Each card can be
 * assigned to / removed from that user in one click; clicking the card
 * itself opens it (details, permissions, all members) in the editor.
 */
export function PermissionCardsDialog({
  user,
  cards,
  users,
  loading,
  error,
  onRetry,
  onOpenCard,
  onCreate,
  onToggleMember,
  onClose,
}: {
  /** The user whose Permissions button opened this; null = closed. */
  user: ManagedUser | null;
  cards: PermissionCard[];
  users: ManagedUser[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenCard: (card: PermissionCard) => void;
  onCreate: () => void;
  onToggleMember: (
    card: PermissionCard,
    user: ManagedUser,
    assign: boolean,
  ) => Promise<void>;
  onClose: () => void;
}) {
  const [busyCardId, setBusyCardId] = useState<number | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const usersById = new Map(users.map((u) => [u.id, u]));

  async function toggle(card: PermissionCard, assign: boolean) {
    if (!user || busyCardId !== null) return;
    setBusyCardId(card.id);
    setToggleError(null);
    try {
      await onToggleMember(card, user, assign);
    } catch (err) {
      setToggleError(
        err instanceof Error ? err.message : "Could not update the card.",
      );
    } finally {
      setBusyCardId(null);
    }
  }

  return (
    <Dialog open={!!user} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        data-client-brand
        showCloseButton={false}
        className="flex max-h-[85dvh] min-h-[420px] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl sm:max-w-[960px]"
      >
        <DialogHeader className="shrink-0 border-b border-slate-200 px-5 py-4 sm:px-7">
          <div className="flex flex-wrap items-center justify-between gap-4 pr-8">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
                <IdCard className="size-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-indigo-700">
                  Access control
                </p>
                <DialogTitle className="mt-1 text-lg font-semibold text-slate-950">
                  Permission cards
                </DialogTitle>
                <DialogDescription className="mt-0.5 truncate text-xs text-slate-500">
                  Assign cards to{" "}
                  <strong className="font-semibold text-slate-700">
                    {user?.displayName || user?.email}
                  </strong>
                  , or open a card to edit it.
                </DialogDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                onClick={onCreate}
                className="gap-2 bg-indigo-700 text-white hover:bg-indigo-800"
              >
                <Plus className="size-4" />
                Create card
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/60 px-5 py-5 sm:px-7">
          {toggleError && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <p>{toggleError}</p>
            </div>
          )}
          {loading && cards.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-sm text-slate-500">
              <Loader2 className="size-6 animate-spin text-indigo-600" />
              Loading cards...
            </div>
          ) : error ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
              <div className="flex size-11 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                <AlertCircle className="size-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                Cards could not be loaded
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-500">{error}</p>
              <Button
                type="button"
                variant="outline"
                className={`mt-4 ${LIGHT_OUTLINE_BUTTON}`}
                onClick={onRetry}
              >
                <RefreshCw data-icon="inline-start" />
                Try again
              </Button>
            </div>
          ) : cards.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
              <div className="flex size-12 items-center justify-center rounded-xl border border-dashed border-indigo-200 bg-white text-indigo-600">
                <IdCard className="size-5" />
              </div>
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                No permission cards yet
              </h3>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                Create a card like &ldquo;Cut Planner&rdquo; once, then assign
                it to everyone who does that job.
              </p>
              <Button
                type="button"
                variant="outline"
                className={`mt-4 ${LIGHT_OUTLINE_BUTTON}`}
                onClick={onCreate}
              >
                <Plus data-icon="inline-start" />
                Create your first card
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {cards.map((card) => (
                <CardTile
                  key={card.id}
                  card={card}
                  members={card.userIds.flatMap(
                    (id) => usersById.get(id) ?? [],
                  )}
                  assigned={!!user && card.userIds.includes(user.id)}
                  busy={busyCardId === card.id}
                  toggleDisabled={busyCardId !== null}
                  onOpen={() => onOpenCard(card)}
                  onToggle={(assign) => toggle(card, assign)}
                />
              ))}
            </div>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          title="Close"
          onClick={onClose}
          className="absolute right-4 top-4 z-10 text-slate-500 hover:text-slate-900"
        >
          <X className="size-4" />
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function CardTile({
  card,
  members,
  assigned,
  busy,
  toggleDisabled,
  onOpen,
  onToggle,
}: {
  card: PermissionCard;
  members: ManagedUser[];
  assigned: boolean;
  busy: boolean;
  toggleDisabled: boolean;
  onOpen: () => void;
  onToggle: (assign: boolean) => void;
}) {
  const departments = PERMISSION_DEPARTMENTS.map(({ id, label }) => ({
    label,
    count: card.permissions.filter((p) => p.department === id).length,
  })).filter((d) => d.count > 0);

  return (
    // The whole tile opens the card via a full-size button underneath; the
    // assign toggle sits above it, so no button is nested in another.
    <div
      className={`group relative flex min-h-[184px] flex-col rounded-xl border bg-white p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md ${
        assigned
          ? "border-indigo-300 ring-1 ring-indigo-100"
          : "border-slate-200 hover:border-indigo-200"
      }`}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${card.name}`}
        className="absolute inset-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
      />
      <div className="pointer-events-none flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100">
          <IdCard className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-slate-900">
            {card.name}
          </span>
          <span className="mt-0.5 line-clamp-2 block text-[11px] leading-relaxed text-slate-500">
            {card.description || "No description"}
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-500" />
      </div>

      <div className="pointer-events-none mt-3 flex flex-wrap gap-1.5">
        {departments.length === 0 ? (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
            No permissions yet
          </span>
        ) : (
          departments.map((d) => (
            <span
              key={d.label}
              className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums"
            >
              {d.label} · {d.count}
            </span>
          ))
        )}
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 tabular-nums">
          {countGrantable(toPermissionKeys(card.permissions))} actions
        </span>
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className="pointer-events-none flex items-center">
          {members.length === 0 ? (
            <span className="text-[11px] text-slate-400">No members</span>
          ) : (
            <>
              {members.slice(0, MAX_AVATARS).map((u, i) => (
                <span
                  key={u.id}
                  className={`flex size-6 items-center justify-center rounded-full bg-slate-900 text-[9px] font-bold text-white ring-2 ring-white ${i > 0 ? "-ml-1.5" : ""}`}
                >
                  {initialsFor(u)}
                </span>
              ))}
              {members.length > MAX_AVATARS && (
                <span className="-ml-1.5 flex size-6 items-center justify-center rounded-full bg-slate-200 text-[9px] font-bold text-slate-700 ring-2 ring-white">
                  +{members.length - MAX_AVATARS}
                </span>
              )}
              <span className="ml-2 text-[11px] font-medium text-slate-600 tabular-nums">
                {members.length}
              </span>
            </>
          )}
        </span>
        <button
          type="button"
          disabled={toggleDisabled}
          onClick={() => onToggle(!assigned)}
          className={`relative z-10 inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
            assigned
              ? "border-indigo-200 bg-indigo-50 text-indigo-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              : "border-slate-200 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
          }`}
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : assigned ? (
            <Check className="size-3.5" />
          ) : (
            <Plus className="size-3.5" />
          )}
          {assigned ? "Assigned" : "Assign"}
        </button>
      </div>
    </div>
  );
}
