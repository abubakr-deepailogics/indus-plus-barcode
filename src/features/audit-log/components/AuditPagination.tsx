"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { pageNumbers } from "./page-numbers";

type Props = {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  disabled?: boolean;
  onPageChange: (page: number) => void;
};

/** "Showing 101–200 of 4,532" plus Previous / 1 … 5 6 7 … 46 / Next. */
export function AuditPagination({ page, totalPages, total, pageSize, disabled, onPageChange }: Props) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500" aria-label="Audit log pages">
      <span className="tabular-nums">
        {total === 0 ? "No entries" : `Showing ${first.toLocaleString()}–${last.toLocaleString()} of ${total.toLocaleString()}`}
      </span>
      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={disabled || page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
            <ChevronLeft className="size-3.5" />
          </Button>
          {pageNumbers(page, totalPages).map((item, index) =>
            item === "…" ? (
              <span key={`gap-${index}`} className="px-1.5 text-slate-400">…</span>
            ) : (
              <Button
                key={item}
                size="sm"
                variant={item === page ? "default" : "outline"}
                disabled={disabled}
                onClick={() => item !== page && onPageChange(item)}
                aria-current={item === page ? "page" : undefined}
                className="min-w-8 tabular-nums"
              >
                {item}
              </Button>
            ),
          )}
          <Button size="sm" variant="outline" disabled={disabled || page >= totalPages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      )}
    </nav>
  );
}
