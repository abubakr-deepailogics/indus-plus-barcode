"use client";

import { useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, IdCard, Loader2, SlidersHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ManagedUser, PermissionCard } from "@/features/auth/types";

/**
 * A user's "Permissions" button: a dropdown of every permission card. A user
 * holds one card at most — picking a card assigns it (replacing any current
 * one); picking the current (checked) card removes it.
 */
export function UserCardMenu({
  user,
  cards,
  loading,
  disabled,
  disabledReason,
  className,
  onToggle,
}: {
  user: ManagedUser;
  cards: PermissionCard[];
  loading: boolean;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
  /** Saves the change; must handle (not throw) its own errors. */
  onToggle: (card: PermissionCard, assign: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  async function pick(card: PermissionCard, assign: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await onToggle(card, assign);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled || busy}
        title={disabled ? disabledReason : undefined}
        className={className}
      >
        {busy ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <SlidersHorizontal className="size-3.5" />
        )}
        Permissions
        <ChevronDown className="size-3 opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-lg"
      >
        {/* Base UI requires a menu label to sit inside a group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 pb-1.5 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
            Assign card
          </DropdownMenuLabel>
          {loading && cards.length === 0 ? (
            <p className="flex items-center gap-2 px-2 py-3 text-xs text-slate-500">
              <Loader2 className="size-3.5 animate-spin text-slate-500" />
              Loading cards...
            </p>
          ) : cards.length === 0 ? (
            <p className="px-2 py-3 text-xs leading-relaxed text-slate-500">
              No cards yet. Create one from Permission cards.
            </p>
          ) : (
            cards.map((card) => {
              const assigned = card.userIds.includes(user.id);
              return (
                // Base UI's item directly (not the shared DropdownMenuItem):
                // its focus styles recolour every descendant, which hid this
                // two-line item's text on hover.
                <Menu.Item
                  key={card.id}
                  onClick={() => void pick(card, !assigned)}
                  className={`flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2 py-2 outline-none transition-colors ${
                    assigned
                      ? "bg-slate-100 data-[highlighted]:bg-slate-200"
                      : "data-[highlighted]:bg-slate-100"
                  }`}
                >
                  <span
                    className={`flex size-7 shrink-0 items-center justify-center rounded-md ${
                      assigned
                        ? "bg-slate-800 text-white"
                        : "bg-white text-slate-500 ring-1 ring-slate-200"
                    }`}
                  >
                    {assigned ? <Check className="size-3.5" /> : <IdCard className="size-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-slate-800">
                      {card.name}
                    </span>
                    <span className="block truncate text-[10px] text-slate-500">
                      {assigned ? "Current card · click to remove" : card.description || "Click to assign"}
                    </span>
                  </span>
                </Menu.Item>
              );
            })
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
