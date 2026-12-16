"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  CopyCheck,
  IdCard,
  Loader2,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  DANGER_BUTTON,
  LIGHT_OUTLINE_BUTTON,
  PRIMARY_BUTTON,
} from "@/features/auth/components/dialog-styles";
import {
  ALL_PERMISSION_KEYS,
  countGrantable,
  fromPermissionKeys,
  toPermissionKeys,
} from "@/features/auth/permissions-schema";
import type {
  ManagedUser,
  PermissionCard,
  PermissionCardInput,
} from "@/features/auth/types";

type Tab = "permissions" | "members";

function sameSet<T>(a: Set<T>, b: Set<T>): boolean {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

/**
 * Other cards granting exactly the same permissions as `granted` (members
 * are ignored). Only currently grantable keys are compared, so a stale row
 * on an old card can't hide a real duplicate. An empty set never matches:
 * every empty card would otherwise "duplicate" every other one.
 */
export function findDuplicateCards(
  granted: Set<string>,
  cards: PermissionCard[],
  excludeId: number | null,
): PermissionCard[] {
  const grantable = (keys: Iterable<string>) =>
    new Set([...keys].filter((key) => ALL_PERMISSION_KEYS.has(key)));
  const target = grantable(granted);
  if (target.size === 0) return [];
  return cards.filter(
    (c) =>
      c.id !== excludeId &&
      sameSet(grantable(toPermissionKeys(c.permissions)), target),
  );
}

type DeletionImpact = {
  user: ManagedUser;
  otherCards: number;
  losesAll: boolean;
};

/**
 * Who is on `card` and what deleting it leaves them with. Access is the union
 * of a user's cards, so only members with no other card end up with nothing
 * (admins keep full access regardless). Those are listed first.
 */
export function deletionImpact(
  card: PermissionCard,
  allCards: PermissionCard[],
  users: ManagedUser[],
): DeletionImpact[] {
  const usersById = new Map(users.map((u) => [u.id, u]));
  return card.userIds
    .flatMap((id) => {
      const user = usersById.get(id);
      if (!user) return [];
      const otherCards = allCards.filter(
        (c) => c.id !== card.id && c.userIds.includes(id),
      ).length;
      return [
        { user, otherCards, losesAll: !user.isAdmin && otherCards === 0 },
      ];
    })
    .sort((a, b) => Number(b.losesAll) - Number(a.losesAll));
}

/**
 * Create (card = null) or view/edit a permission card: its details, its
 * permissions (same editor as per-user permissions) and its members.
 * Mount it only while open — state is seeded from `card` once.
 */
export function PermissionCardDialog({
  card,
  cards,
  users,
  onClose,
  onSave,
  onDelete,
  editable = true,
  deletable = true,
  lockedReason,
}: {
  card: PermissionCard | null;
  /** All cards, to tell who keeps access from another card on delete. */
  cards: PermissionCard[];
  users: ManagedUser[];
  onClose: () => void;
  onSave: (id: number | null, input: PermissionCardInput) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  /** False: the card opens read-only (no Save). */
  editable?: boolean;
  /** False: no "Delete card". */
  deletable?: boolean;
  /** Shown in the footer when the card is read-only, to say why. */
  lockedReason?: string;
}) {
  const initial = useMemo(
    () => ({
      name: card?.name ?? "",
      description: card?.description ?? "",
      granted: toPermissionKeys(card?.permissions ?? []),
      members: new Set(card?.userIds ?? []),
    }),
    [card],
  );
  const [tab, setTab] = useState<Tab>("permissions");
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [granted, setGranted] = useState(initial.granted);
  const [members, setMembers] = useState(initial.members);
  const [busy, setBusy] = useState<"saving" | "deleting" | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Set when Save finds another card with the same permissions; the user
  // then confirms ("Create anyway") or goes back to change them.
  const [duplicates, setDuplicates] = useState<PermissionCard[] | null>(null);

  const isNew = card === null;
  const permissionCount = countGrantable(granted);
  const isDirty =
    name.trim() !== initial.name ||
    description.trim() !== initial.description ||
    !sameSet(granted, initial.granted) ||
    !sameSet(members, initial.members);
  const canSave = editable && !busy && name.trim().length > 0 && (isNew || isDirty);
  const locked = !editable || !!busy;

  function toggleKeys(keys: string[], checked: boolean) {
    setGranted((previous) => {
      const next = new Set(previous);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  function toggleMember(userId: number, checked: boolean) {
    setMembers((previous) => {
      const next = new Set(previous);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  }

  function close() {
    if (!busy) onClose();
  }

  async function save() {
    if (!canSave) return;
    const matches = findDuplicateCards(granted, cards, card?.id ?? null);
    if (matches.length > 0) {
      setDuplicates(matches);
      return;
    }
    await persist();
  }

  async function persist() {
    setDuplicates(null);
    setBusy("saving");
    setError(null);
    try {
      await onSave(card?.id ?? null, {
        name: name.trim(),
        description: description.trim(),
        permissions: fromPermissionKeys(granted),
        userIds: [...members],
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the card.");
      setBusy(null);
    }
  }

  async function remove() {
    if (!card || busy) return;
    setBusy("deleting");
    setDeleteError(null);
    try {
      await onDelete(card.id);
      onClose();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete the card.",
      );
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        data-client-brand
        showCloseButton={false}
        className="flex h-[90dvh] max-h-[820px] min-h-[520px] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl sm:max-w-[1080px]"
      >
        <DialogHeader className="shrink-0 gap-4 border-b border-slate-200 px-5 py-4 sm:px-7">
          <div className="flex items-center gap-3 pr-8">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <IdCard className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-indigo-700">
                Permission card
              </p>
              <DialogTitle className="mt-1 truncate text-lg font-semibold text-slate-950">
                {isNew ? "New permission card" : name.trim() || card.name}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Name the card, choose its permissions and assign users to it.
              </DialogDescription>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] sm:items-end">
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="card-name"
                className="text-xs font-semibold text-slate-700"
              >
                Card name
              </Label>
              <Input
                id="card-name"
                value={name}
                maxLength={100}
                placeholder="e.g. Cut Planner"
                onChange={(e) => setName(e.target.value)}
                readOnly={!editable}
                className="h-9 rounded-lg border-slate-200 bg-white text-sm text-slate-900 dark:bg-white"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="card-description"
                className="text-xs font-semibold text-slate-700"
              >
                Description{" "}
                <span className="font-normal text-slate-400">(optional)</span>
              </Label>
              <Input
                id="card-description"
                value={description}
                maxLength={300}
                placeholder="Who is this card for?"
                onChange={(e) => setDescription(e.target.value)}
                readOnly={!editable}
                className="h-9 rounded-lg border-slate-200 bg-white text-sm text-slate-900 dark:bg-white"
              />
            </div>
            <div
              role="tablist"
              aria-label="Card sections"
              className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
            >
              {(
                [
                  ["permissions", ShieldCheck, "Permissions", permissionCount],
                  ["members", Users, "Members", members.size],
                ] as const
              ).map(([id, Icon, label, count]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-semibold transition-colors ${
                    tab === id
                      ? "bg-white text-indigo-700 shadow-sm"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Icon className="size-3.5" />
                  {label}
                  <span className="rounded-full bg-slate-200/70 px-1.5 text-[10px] tabular-nums text-slate-600">
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </DialogHeader>

        {tab === "permissions" ? (
          <PermissionEditor
            granted={granted}
            onChange={toggleKeys}
            disabled={locked}
          />
        ) : (
          <MembersPanel
            users={users}
            members={members}
            disabled={locked}
            onToggle={toggleMember}
          />
        )}

        <div className="flex shrink-0 flex-col gap-3 border-t border-slate-200 bg-slate-50/80 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
          <div className="flex min-h-5 items-center gap-3 text-xs">
            {!isNew && deletable && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setDeleteError(null);
                  setConfirmingDelete(true);
                }}
                className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              >
                <Trash2 data-icon="inline-start" />
                Delete card
              </Button>
            )}
            {!editable ? (
              <span className="text-slate-500">{lockedReason ?? "You can view this card but not change it."}</span>
            ) : error ? (
              <span className="flex items-center gap-2 text-rose-700">
                <AlertCircle className="size-4 shrink-0" />
                {error}
              </span>
            ) : !name.trim() ? (
              <span className="text-slate-500">
                Give the card a name to save it.
              </span>
            ) : isDirty && !isNew ? (
              <span className="flex items-center gap-2 font-medium text-amber-800">
                <span className="size-1.5 rounded-full bg-amber-500" />
                Unsaved changes — they apply to all {members.size} members
              </span>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!!busy}
              onClick={close}
              className={LIGHT_OUTLINE_BUTTON}
            >
              Cancel
            </Button>
            {editable && (
            <Button
              type="button"
              disabled={!canSave}
              onClick={save}
              className={`min-w-[124px] ${PRIMARY_BUTTON}`}
            >
              {busy === "saving" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {busy === "saving"
                ? "Saving..."
                : isNew
                  ? "Create card"
                  : "Save card"}
            </Button>
            )}
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          title="Close"
          disabled={!!busy}
          onClick={close}
          className="absolute right-4 top-4 z-10 text-slate-500 hover:text-slate-900"
        >
          <X className="size-4" />
        </Button>
      </DialogContent>
      {duplicates && (
        <DuplicateCardWarning
          duplicates={duplicates}
          actions={permissionCount}
          isNew={isNew}
          onBack={() => setDuplicates(null)}
          onConfirm={persist}
        />
      )}
      {card && confirmingDelete && (
        <DeleteCardConfirm
          card={card}
          impact={deletionImpact(card, cards, users)}
          deleting={busy === "deleting"}
          error={deleteError}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={remove}
        />
      )}
    </Dialog>
  );
}

/** Warns that another card already grants exactly these permissions. */
function DuplicateCardWarning({
  duplicates,
  actions,
  isNew,
  onBack,
  onConfirm,
}: {
  duplicates: PermissionCard[];
  actions: number;
  isNew: boolean;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const single = duplicates.length === 1;
  return (
    <Dialog open onOpenChange={(open) => !open && onBack()}>
      <DialogContent
        data-client-brand
        showCloseButton={false}
        className="w-full max-w-[calc(100%-2rem)] gap-0 overflow-hidden border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl sm:max-w-[440px]"
      >
        <div className="px-6 pt-6">
          <div className="flex size-11 items-center justify-center rounded-full bg-amber-50 text-amber-600 ring-8 ring-amber-50/50">
            <CopyCheck className="size-5" />
          </div>
          <DialogTitle className="mt-4 text-base font-semibold text-slate-950">
            {single
              ? "A card with these permissions already exists"
              : "Cards with these permissions already exist"}
          </DialogTitle>
          <DialogDescription className="mt-1.5 text-sm leading-relaxed text-slate-500">
            {single ? "This card" : "Each of these cards"} already grants
            exactly the same {actions} {actions === 1 ? "action" : "actions"}.
            Assigning people to {single ? "it" : "one of them"} keeps your cards
            easier to manage.
          </DialogDescription>
        </div>

        <ul className="mx-6 mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
          {duplicates.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100">
                <IdCard className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-slate-900">
                  {c.name}
                </span>
                {c.description && (
                  <span className="block truncate text-[11px] text-slate-500">
                    {c.description}
                  </span>
                )}
              </span>
              <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200 tabular-nums">
                {c.userIds.length}{" "}
                {c.userIds.length === 1 ? "member" : "members"}
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex justify-end gap-2 border-t border-slate-200 bg-slate-50/80 px-6 py-3.5">
          <Button
            type="button"
            variant="outline"
            onClick={onBack}
            className={LIGHT_OUTLINE_BUTTON}
          >
            Go back
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            className={`min-w-[124px] ${PRIMARY_BUTTON}`}
          >
            {isNew ? "Create anyway" : "Save anyway"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Spells out exactly who is affected before a card is deleted. */
function DeleteCardConfirm({
  card,
  impact,
  deleting,
  error,
  onCancel,
  onConfirm,
}: {
  card: PermissionCard;
  impact: DeletionImpact[];
  deleting: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const actions = countGrantable(toPermissionKeys(card.permissions));
  const losingAll = impact.filter((i) => i.losesAll).length;
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

  return (
    <Dialog open onOpenChange={(open) => !open && !deleting && onCancel()}>
      <DialogContent
        data-client-brand
        showCloseButton={false}
        className="w-full max-w-[calc(100%-2rem)] gap-0 overflow-hidden border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl sm:max-w-[460px]"
      >
        <div className="px-6 pt-6">
          <div className="flex size-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-8 ring-rose-50/50">
            <Trash2 className="size-5" />
          </div>
          <DialogTitle className="mt-4 text-base font-semibold text-slate-950">
            Delete &ldquo;{card.name}&rdquo;?
          </DialogTitle>
          <DialogDescription className="mt-1.5 text-sm leading-relaxed text-slate-500">
            {impact.length === 0
              ? "No one is assigned to this card, so nobody loses access. This can\u2019t be undone."
              : `Its ${actions} ${actions === 1 ? "action is" : "actions are"} removed from ${people(impact.length)} right away. This can\u2019t be undone.`}
          </DialogDescription>
        </div>

        {impact.length > 0 && (
          <div className="mt-4 px-6">
            {losingAll > 0 && (
              <div className="mb-3 flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-900">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-rose-600" />
                <p>
                  <strong>
                    {people(losingAll)} will have no permissions at all
                  </strong>{" "}
                  and won&rsquo;t be able to open any page until you assign
                  {losingAll === 1 ? " them" : " each of them"} another card.
                </p>
              </div>
            )}
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              Assigned to {people(impact.length)}
            </p>
            <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
              {impact.map(({ user, otherCards, losesAll }) => (
                <li
                  key={user.id}
                  className="flex items-center gap-3 px-3 py-2.5"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white">
                    {initialsFor(user)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-slate-900">
                      {user.displayName || user.email}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {user.email}
                    </span>
                  </span>
                  {user.isAdmin ? (
                    <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                      Admin · full access
                    </span>
                  ) : losesAll ? (
                    <span className="shrink-0 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 ring-1 ring-rose-200">
                      No access left
                    </span>
                  ) : (
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                      Keeps {otherCards} other{" "}
                      {otherCards === 1 ? "card" : "cards"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mx-6 mt-3 flex items-center gap-2 text-xs text-rose-700"
          >
            <AlertCircle className="size-4 shrink-0" />
            {error}
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2 border-t border-slate-200 bg-slate-50/80 px-6 py-3.5">
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={onCancel}
            className={LIGHT_OUTLINE_BUTTON}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className={`min-w-[116px] ${DANGER_BUTTON}`}
          >
            {deleting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 data-icon="inline-start" />
            )}
            {deleting ? "Deleting..." : "Delete card"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MembersPanel({
  users,
  members,
  disabled,
  onToggle,
}: {
  users: ManagedUser[];
  members: Set<number>;
  disabled: boolean;
  onToggle: (userId: number, checked: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = users
    .filter(
      (u) =>
        !query ||
        u.email.toLowerCase().includes(query) ||
        u.displayName.toLowerCase().includes(query),
    )
    .sort((a, b) =>
      (a.displayName || a.email).localeCompare(b.displayName || b.email),
    );

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-white">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3 sm:px-7">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input
            aria-label="Search users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or email"
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
          />
        </div>
        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
          {members.size} of {users.length} users assigned
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-7">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-500">
            <Users className="mb-2 size-5 text-slate-400" />
            {users.length === 0
              ? "No users yet."
              : "No users match your search."}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {visible.map((u) => {
              const checked = members.has(u.id);
              return (
                <label
                  key={u.id}
                  title={
                    u.isAdmin
                      ? "Administrators already have full access."
                      : undefined
                  }
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 ${
                    checked
                      ? "border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50/70"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <Checkbox
                    checked={checked}
                    // Admins have every permission anyway; only allow unassigning.
                    disabled={disabled || (u.isAdmin && !checked)}
                    onCheckedChange={(value) => onToggle(u.id, value === true)}
                  />
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white">
                    {initialsFor(u)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-slate-900">
                      {u.displayName || u.email}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {u.email}
                    </span>
                  </span>
                  {u.isAdmin ? (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                      Full access
                    </span>
                  ) : !u.isActive ? (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
                      Disabled
                    </span>
                  ) : null}
                </label>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
