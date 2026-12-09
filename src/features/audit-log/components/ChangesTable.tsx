import type { AuditLogEntry } from "../types";

function formatValue(value: unknown) {
  if (value === undefined) return <span className="text-slate-300">—</span>;
  if (value === null || value === "") return <span className="italic text-slate-400">empty</span>;
  return <span className="break-all">{typeof value === "object" ? JSON.stringify(value) : String(value)}</span>;
}

/**
 * Every change in one audit entry: Before/After for updates, the values for
 * inserts or deletes, the details for sign-in events. Used by the detail
 * dialog and the hover card on the Changes column.
 */
export function ChangesTable({ entry }: { entry: Pick<AuditLogEntry, "tableName" | "action" | "changes"> }) {
  const isAuthEvent = entry.tableName === "Auth";
  if (entry.action === "U" && entry.changes.length === 0) {
    return (
      <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
        A protected column changed (for example a password or a file). Its value is never stored.
      </p>
    );
  }
  if (entry.changes.length === 0) return <p className="text-xs text-slate-500">No details recorded.</p>;

  const showBefore = !isAuthEvent && entry.action !== "I";
  const showAfter = isAuthEvent || entry.action !== "D";
  return (
    <table className="w-full border-collapse text-xs">
      <thead>
        <tr className="border-b border-slate-200 text-left text-[10px] uppercase tracking-wider text-slate-500">
          <th className="py-1.5 pr-3 font-semibold">{isAuthEvent ? "Detail" : "Column"}</th>
          {showBefore && <th className="py-1.5 pr-3 font-semibold">Before</th>}
          {showAfter && <th className="py-1.5 font-semibold">{isAuthEvent ? "Value" : "After"}</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {entry.changes.map((change) => (
          <tr key={change.column} className="align-top">
            <td className="py-1.5 pr-3 font-medium text-slate-700">{change.column}</td>
            {showBefore && <td className="py-1.5 pr-3 text-slate-600">{formatValue(change.oldValue)}</td>}
            {showAfter && <td className="py-1.5 text-slate-900">{formatValue(change.newValue)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
