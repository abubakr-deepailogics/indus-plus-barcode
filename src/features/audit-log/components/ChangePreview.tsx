import type { AuditLogRow } from "../types";
import { formatAuditValue } from "./audit-labels";

function Value({ value, className }: { value: unknown; className: string }) {
  const empty = value === undefined || value === null || value === "";
  const full = empty ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return (
    <span className={empty ? "italic text-slate-400" : className} title={full.length > 40 ? full : undefined}>
      {formatAuditValue(value)}
    </span>
  );
}

/** The "Changes" cell: what an edit changed, at a glance. Full details are in the row's dialog. */
export function ChangePreview({ row }: { row: AuditLogRow }) {
  const isAuth = row.tableName === "Auth";
  if (!isAuth && row.action === "I") return <span className="text-slate-500">New record</span>;
  if (!isAuth && row.action === "D") return <span className="text-rose-600">Record removed</span>;
  if (row.changePreview.length === 0) {
    return row.action === "U" ? <span className="italic text-amber-700">Protected column changed</span> : <span className="text-slate-300">—</span>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-0.5 py-0.5 text-[11px] leading-tight">
      {row.changePreview.map((change) => (
        <div key={change.column} className="flex min-w-0 flex-wrap items-baseline gap-x-1">
          <span className="font-semibold text-slate-700">{change.column}:</span>
          {isAuth ? (
            <Value value={change.newValue} className="text-slate-800" />
          ) : (
            <>
              <Value value={change.oldValue} className="text-slate-400 line-through" />
              <span className="text-slate-400">→</span>
              <Value value={change.newValue} className="font-medium text-slate-900" />
            </>
          )}
        </div>
      ))}
      {row.moreChanges > 0 && <span className="text-[10px] font-semibold text-indigo-600">+{row.moreChanges} more</span>}
    </div>
  );
}
