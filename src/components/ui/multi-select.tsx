"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

type MultiSelectProps = {
  options: Array<{ value: string; label: string }>;
  value: string[];
  onChange: (value: string[]) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
};

// Compact checkbox dropdown. Selection order is not significant; `value`
// always comes back in the options' order.
export function MultiSelect({ options, value, onChange, placeholder, ariaLabel, className }: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const selected = new Set(value);
  const allSelected = options.length > 0 && options.every((option) => selected.has(option.value));
  const toggle = (optionValue: string) =>
    onChange(
      options
        .map((option) => option.value)
        .filter((candidate) => (candidate === optionValue ? !selected.has(candidate) : selected.has(candidate))),
    );
  const summary =
    value.length === 0
      ? placeholder
      : value.length <= 2
        ? options.filter((option) => selected.has(option.value)).map((option) => option.label).join(", ")
        : `${value.length} selected`;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "flex min-w-36 max-w-56 items-center justify-between gap-2 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-rose-500",
          className,
        )}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 top-[calc(100%+0.35rem)] z-50 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xl"
        >
          {options.length === 0 ? (
            <div className="px-3 py-2 text-xs text-slate-500">Nothing to select</div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onChange(allSelected ? [] : options.map((option) => option.value))}
                className="w-full rounded-lg px-3 py-1.5 text-left text-xs font-bold text-indigo-700 hover:bg-slate-50"
              >
                {allSelected ? "Clear all" : "Select all"}
              </button>
              <div className="max-h-56 overflow-y-auto">
                {options.map((option) => {
                  const isSelected = selected.has(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => toggle(option.value)}
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <span
                        className={cn(
                          "flex size-4 shrink-0 items-center justify-center rounded border",
                          isSelected ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300",
                        )}
                      >
                        {isSelected && <Check className="size-3" />}
                      </span>
                      <span className="truncate">{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
