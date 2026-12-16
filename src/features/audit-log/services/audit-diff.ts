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

/** Columns every edit touches; left out of the list preview (still in the detail view). */
const PREVIEW_IGNORED_COLUMNS = new Set(["UpdatedAt", "UpdatedBy"]);
export const PREVIEW_LIMIT = 3;

/**
 * Short "what changed" for the list: for an update, the changed columns minus
 * the UpdatedAt/UpdatedBy stamp; for a sign-in event, its details. Inserts and
 * deletes get no preview (the list says "New record" / "Record removed").
 * At most PREVIEW_LIMIT items, plus how many more there are.
 */
export function previewChanges(
  action: string,
  tableName: string,
  oldValues: JsonObject | null,
  newValues: JsonObject | null,
): { preview: AuditChange[]; more: number } {
  let changes: AuditChange[];
  if (tableName === "Auth") changes = diffAuditValues(null, newValues);
  else if (action === "U") changes = diffAuditValues(oldValues, newValues).filter((c) => !PREVIEW_IGNORED_COLUMNS.has(c.column));
  else changes = [];
  return { preview: changes.slice(0, PREVIEW_LIMIT), more: Math.max(0, changes.length - PREVIEW_LIMIT) };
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

  const p = (a: string, t: string, o: JsonObject | null, n: JsonObject | null) => {
    const r = previewChanges(a, t, o, n);
    return `${key(r.preview)}|+${r.more}`;
  };
  // update: the UpdatedAt/UpdatedBy stamp is left out
  console.assert(p("U", "CutPlanning", { Shade: "a", UpdatedAt: 1, UpdatedBy: "x" }, { Shade: "A", UpdatedAt: 2, UpdatedBy: "y" }) === "Shade:a>A|+0", "preview hides the stamp");
  // more than 3 changes: 3 shown, rest counted
  console.assert(p("U", "T", { a: 1, b: 1, c: 1, d: 1, e: 1 }, { a: 2, b: 2, c: 2, d: 2, e: 2 }) === "a:1>2,b:1>2,c:1>2|+2", "preview caps at 3");
  // only the stamp (or a protected column) changed: nothing to preview
  console.assert(p("U", "Users", { UpdatedAt: 1 }, { UpdatedAt: 2 }) === "|+0", "stamp-only -> empty preview");
  // insert / delete: no preview
  console.assert(p("I", "T", null, { a: 1 }) === "|+0" && p("D", "T", { a: 1 }, null) === "|+0", "insert/delete -> empty");
  // sign-in event: its details
  console.assert(p("LOGIN_FAILED", "Auth", null, { reason: "wrong_password" }) === "reason:undefined>wrong_password|+0", "auth details");
  // eslint-disable-next-line no-console -- self-check demo output
  console.log("audit-diff demo OK");
}
