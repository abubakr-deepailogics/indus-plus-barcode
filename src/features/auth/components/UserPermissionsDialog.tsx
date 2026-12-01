"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  IdCard,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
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
import { PermissionEditor } from "@/features/auth/components/PermissionEditor";
import { initialsFor } from "@/features/auth/user-display";
import {
  ALL_PERMISSION_KEYS,
  countGrantable,
  fromPermissionKeys,
  toPermissionKeys,
} from "@/features/auth/permissions-schema";
import {
  fetchUserPermissions,
  saveUserPermissionsRequest,
} from "@/features/auth/services/users-client.service";
import type { ManagedUser } from "@/features/auth/types";

function setsMatch(left: Set<string>, right: Set<string>): boolean {
  return left.size === right.size && [...left].every((key) => right.has(key));
}

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; original: Set<string> };

/** One user's own permissions. Card-based access is shown, edited on the card. */
export function UserPermissionsDialog({
  user,
  cardNames = [],
  onOpenChange,
}: {
  user: ManagedUser | null;
  /** Names of the permission cards this user is assigned to. */
  cardNames?: string[];
  onOpenChange: (open: boolean) => void;
}) {
  if (!user) return null;
  // key: fresh state (and a fresh fetch) per user.
  return (
    <UserPermissionsContent
      key={user.id}
      user={user}
      cardNames={cardNames}
      onClose={() => onOpenChange(false)}
    />
  );
}

function UserPermissionsContent({
  user,
  cardNames,
  onClose,
}: {
  user: ManagedUser;
  cardNames: string[];
  onClose: () => void;
}) {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [granted, setGranted] = useState<Set<string>>(new Set());
  const [reloadVersion, setReloadVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    fetchUserPermissions(user.id)
      .then((permissions) => {
        if (!current) return;
        const keys = toPermissionKeys(permissions);
        setGranted(keys);
        setLoad({ status: "ready", original: keys });
      })
      .catch((error: unknown) => {
        if (!current) return;
        setLoad({
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : "Could not load this user's permissions.",
        });
      });
    return () => {
      current = false;
    };
  }, [user.id, reloadVersion]);

  const isAdmin = user.isAdmin;
  const ready = load.status === "ready";
  const isDirty = ready && !setsMatch(granted, load.original);
  const shown = isAdmin ? ALL_PERMISSION_KEYS : granted;

  function toggle(keys: string[], checked: boolean) {
    setGranted((previous) => {
      const next = new Set(previous);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function close() {
    if (!saving) onClose();
  }

  async function save() {
    if (isAdmin || !isDirty) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveUserPermissionsRequest(user.id, fromPermissionKeys(granted));
      onClose();
    } catch (error: unknown) {
      setSaveError(
        error instanceof Error ? error.message : "Could not save permissions.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        data-client-brand
        showCloseButton={false}
        className="flex h-[88dvh] max-h-[780px] min-h-[500px] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl sm:max-w-[1080px]"
      >
        <DialogHeader className="shrink-0 border-b border-slate-200 px-5 py-4 sm:px-7">
          <div className="flex items-start justify-between gap-4 pr-8 sm:items-center">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
                <ShieldCheck className="size-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-indigo-700">
                  Access control
                </p>
                <DialogTitle className="mt-1 text-lg font-semibold text-slate-950">
                  Page permissions
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Choose which pages and actions this user can access.
                </DialogDescription>
              </div>
            </div>

            <div className="flex min-w-0 items-center gap-3">
              <div className="hidden size-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white sm:flex">
                {initialsFor(user)}
              </div>
              <div className="min-w-0 text-right sm:text-left">
                <div className="truncate text-sm font-semibold text-slate-900">
                  {user.displayName || user.email}
                </div>
                <div className="truncate text-xs text-slate-500">
                  {user.email}
                </div>
              </div>
              <span
                className={`hidden rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide sm:inline-flex ${
                  isAdmin
                    ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                    : user.isActive
                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                      : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"
                }`}
              >
                {isAdmin
                  ? "Administrator"
                  : user.isActive
                    ? "Active"
                    : "Disabled"}
              </span>
            </div>
          </div>
        </DialogHeader>

        {load.status === "loading" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-slate-500">
            <Loader2 className="size-6 animate-spin text-indigo-600" />
            Loading permissions...
          </div>
        ) : load.status === "error" ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="flex size-11 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
              <AlertCircle className="size-5" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              Permissions could not be loaded
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
              {load.message}
            </p>
            <Button
              type="button"
              variant="outline"
              className="mt-4"
              onClick={() => {
                setLoad({ status: "loading" });
                setReloadVersion((version) => version + 1);
              }}
            >
              <RefreshCw data-icon="inline-start" />
              Try again
            </Button>
          </div>
        ) : (
          <PermissionEditor
            granted={shown}
            onChange={toggle}
            disabled={saving || isAdmin}
            banner={
              isAdmin ? (
                <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-950">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-amber-700" />
                  <p>
                    <strong>Administrator accounts have full access.</strong>{" "}
                    Individual permissions are shown as inherited and cannot be
                    changed here.
                  </p>
                </div>
              ) : cardNames.length > 0 ? (
                <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-indigo-100 bg-indigo-50/60 px-3.5 py-3 text-xs text-indigo-950">
                  <IdCard className="mt-0.5 size-4 shrink-0 text-indigo-600" />
                  <p>
                    Also gets access from{" "}
                    <strong>{cardNames.join(", ")}</strong>. Those permissions
                    are managed on the card and aren&apos;t shown here.
                  </p>
                </div>
              ) : null
            }
          />
        )}

        <div className="flex shrink-0 flex-col gap-3 border-t border-slate-200 bg-slate-50/80 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="min-h-5 text-xs">
            {saveError ? (
              <span className="flex items-center gap-2 text-rose-700">
                <AlertCircle className="size-4 shrink-0" />
                {saveError}
              </span>
            ) : isAdmin ? (
              <span className="flex items-center gap-2 text-slate-500">
                <ShieldCheck className="size-4" />
                Full access inherited from administrator role
              </span>
            ) : isDirty ? (
              <span className="flex items-center gap-2 font-medium text-amber-800">
                <span className="size-1.5 rounded-full bg-amber-500" />
                Unsaved permission changes
              </span>
            ) : (
              <span className="flex items-center gap-2 text-slate-500">
                <CheckCircle2 className="size-4" />
                {countGrantable(granted)} of {ALL_PERMISSION_KEYS.size} actions
                enabled
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={saving || !isDirty}
              onClick={() => {
                if (load.status === "ready") setGranted(new Set(load.original));
                setSaveError(null);
              }}
            >
              <RotateCcw data-icon="inline-start" />
              Discard changes
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={saving || !isDirty || isAdmin}
              onClick={save}
              className="min-w-[124px]"
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {saving ? "Saving..." : "Save permissions"}
            </Button>
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close permissions dialog"
          title="Close"
          disabled={saving}
          onClick={close}
          className="absolute right-4 top-4 z-10 text-slate-500 hover:text-slate-900"
        >
          <X className="size-4" />
        </Button>
      </DialogContent>
    </Dialog>
  );
}
