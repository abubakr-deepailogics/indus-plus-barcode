import type { AuditChange } from "../types";

type JsonObject = Record<string, unknown>;

export function parseAuditJson(value: string | null): JsonObject | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonObject) : null;
  } catch {
    return null;
  }
}

/**
 * Columns to show for one audit row. Inserts list every new value, deletes
 * every old value, updates only the columns whose value changed. The
 * comparison is exact (case-sensitive), matching the triggers' binary compare.
 */
export function diffAuditValues(oldValues: JsonObject | null, newValues: JsonObject | null): AuditChange[] {
  const columns = [...new Set([...Object.keys(oldValues ?? {}), ...Object.keys(newValues ?? {})])];
  const changes: AuditChange[] = [];
  for (const column of columns) {
    const oldValue = oldValues ? (oldValues[column] ?? null) : undefined;
    const newValue = newValues ? (newValues[column] ?? null) : undefined;
    if (oldValues && newValues && JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changes.push({ column, oldValue, newValue });
  }
  return changes;
}

// ponytail self-check (not auto-run). Verify with:
//   npx tsx -e "import('./src/features/audit-log/services/audit-diff').then(m => m.demo())"
export function demo() {
  const key = (c: AuditChange[]) => c.map((x) => `${x.column}:${String(x.oldValue)}>${String(x.newValue)}`).join(",");
  const cases: [JsonObject | null, JsonObject | null, string][] = [
    // update: only changed columns, case-only edits count, null changes count
    [{ Id: 1, Shade: "a", CutNo: "7", Qty: 5 }, { Id: 1, Shade: "A", CutNo: null, Qty: 5 }, "Shade:a>A,CutNo:7>null"],
    // insert: every new column, no old value
    [null, { Id: 2, Shade: "b" }, "Id:undefined>2,Shade:undefined>b"],
    // delete: every old column, no new value
    [{ Id: 3 }, null, "Id:3>undefined"],
    // update where an excluded column (e.g. PasswordHash) changed: nothing visible
    [{ Id: 4, Email: "x" }, { Id: 4, Email: "x" }, ""],
    // column only present on one side
    [{ Id: 5 }, { Id: 5, Extra: 1 }, "Extra:null>1"],
  ];
  for (const [oldValues, newValues, expected] of cases) {
    const actual = key(diffAuditValues(oldValues, newValues));
    console.assert(actual === expected, `diffAuditValues → ${actual}, expected ${expected}`);
  }
  console.assert(parseAuditJson("not json") === null && parseAuditJson("[1]") === null, "parseAuditJson rejects non-objects");
  // eslint-disable-next-line no-console -- self-check demo output
  console.log("audit-diff demo OK");
}
