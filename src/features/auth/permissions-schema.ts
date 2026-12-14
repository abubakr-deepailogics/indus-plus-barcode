import type { PageKey, PageOperation, PermissionDepartment, UserPermission } from "@/features/auth/types";
import type { DepartmentKey } from "@/lib/department-context";

type OperationDef = { key: PageOperation; label: string };
type SubcategoryDef = { key: PageKey; label: string; operations: OperationDef[] };
type PageDef = { label: string; operations: OperationDef[]; subcategories?: SubcategoryDef[] };

export const PAGE_PERMISSION_SCHEMA: Partial<Record<PageKey, PageDef>> = {
  "cut-planning": {
    label: "Cut Planning",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Generate bundles" },
      { key: "update", label: "Save" },
      { key: "delete", label: "Delete rows" },
    ],
  },
  "cut-report": {
    label: "Cut Report",
    operations: [{ key: "read", label: "View" }],
  },
  "washing-cut-report": {
    label: "Washing Cut Report",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create" },
      { key: "delete", label: "Delete" },
    ],
  },
  "style-bulletin": {
    label: "Style Bulletin",
    operations: [{ key: "read", label: "View" }],
    subcategories: [
      {
        key: "style-bulletin-attachments",
        label: "Attachments",
        operations: [
          { key: "read", label: "View" },
          { key: "create", label: "Add" },
          { key: "delete", label: "Delete" },
        ],
      },
    ],
  },
  "coupon-generation": {
    label: "Coupon Generation",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create" },
    ],
  },
  "coupon-scanning": {
    label: "Coupon Scanning",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create" },
    ],
  },
  "coupon-tracing": {
    label: "Coupon Tracing",
    operations: [
      { key: "read", label: "View" },
      { key: "delete", label: "Delete" },
    ],
    subcategories: [
      {
        key: "coupon-tracing-unscan",
        label: "Unscan",
        operations: [
          { key: "read", label: "View" },
          { key: "create", label: "Unscan" },
        ],
      },
    ],
  },
  "rework-coupon": {
    label: "Rework Coupon",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create" },
    ],
  },
  reports: {
    label: "Reports",
    operations: [{ key: "read", label: "View" }],
  },
  wages: {
    label: "Wages",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create wages" },
      { key: "update", label: "Lock / unlock wages" },
      { key: "delete", label: "Delete wages" },
    ],
  },
  "audit-log": {
    label: "Audit Log",
    operations: [{ key: "read", label: "View" }],
  },
  "manage-users": {
    label: "Manage Users",
    operations: [
      { key: "read", label: "View" },
      { key: "create", label: "Create" },
      { key: "update", label: "Edit" },
      { key: "delete", label: "Delete" },
    ],
  },
};

// Only top-level pages — used to drive the permission editor's page list.
// Subcategories are rendered nested under their parent, not as siblings.
export const PAGE_KEYS = Object.keys(PAGE_PERMISSION_SCHEMA) as PageKey[];

// Pages that live only under the Planning section. Their grants are always
// Planning grants, whichever route renders them (Cut Report is also reachable
// at /sewing/cut-report).
const PLANNING_PAGE_KEYS: PageKey[] = ["cut-planning", "cut-report"];

// App-wide pages that belong to no department. Their grants always live under
// Administration, whichever department the user is browsing.
const ADMINISTRATION_PAGE_KEYS: PageKey[] = ["manage-users", "audit-log"];

// Single source of truth for the permission departments (editor tabs + API
// validation). Planning isn't a production department, just the /planning
// section, so it lives here rather than in DepartmentKey.
export const PERMISSION_DEPARTMENTS: { id: PermissionDepartment; label: string }[] = [
  { id: "sewing", label: "Sewing" },
  { id: "washing", label: "Washing" },
  { id: "finishing", label: "Finishing" },
  { id: "planning", label: "Planning" },
  { id: "administration", label: "Administration" },
];

// Which department's grants apply to a page. Planning pages always use
// Planning grants; GDP has no managed pages yet, so it keeps using the legacy
// Sewing grants.
export function permissionDepartmentFor(
  pageKey: PageKey,
  department: DepartmentKey,
): PermissionDepartment {
  if (PLANNING_PAGE_KEYS.includes(pageKey)) return "planning";
  if (ADMINISTRATION_PAGE_KEYS.includes(pageKey)) return "administration";
  return department === "gdp" ? "sewing" : department;
}

// A permission editor should only offer pages the selected department can
// actually open. Planning pages appear only under Planning; the standalone
// Washing Cut Report is not yet routed in the department application.
const DEPARTMENT_PAGE_KEYS = PAGE_KEYS.filter(
  (pageKey) =>
    !PLANNING_PAGE_KEYS.includes(pageKey) &&
    !ADMINISTRATION_PAGE_KEYS.includes(pageKey) &&
    pageKey !== "washing-cut-report",
);
export const PAGE_KEYS_BY_DEPARTMENT: Record<PermissionDepartment, PageKey[]> = {
  sewing: DEPARTMENT_PAGE_KEYS,
  washing: DEPARTMENT_PAGE_KEYS,
  finishing: DEPARTMENT_PAGE_KEYS,
  planning: PLANNING_PAGE_KEYS,
  administration: ADMINISTRATION_PAGE_KEYS,
};

// Flattened page/subcategory -> allowed operations, for validating a
// UserPermission row regardless of whether its pageKey is a top-level page
// or a nested subcategory (both are valid PageKeys for a permission row).
export const ALLOWED_OPERATIONS_BY_PAGE_KEY: Partial<Record<PageKey, PageOperation[]>> = Object.fromEntries(
  Object.entries(PAGE_PERMISSION_SCHEMA).flatMap(([key, def]) => [
    [key, def.operations.map((op) => op.key)],
    ...(def.subcategories ?? []).map((sub) => [sub.key, sub.operations.map((op) => op.key)] as const),
  ]),
);

const PERMISSION_DEPARTMENT_IDS = new Set<string>(PERMISSION_DEPARTMENTS.map((d) => d.id));

// Server-side guard for any permission row coming from a request body (user
// permissions and permission cards share it).
export function isValidPermission(value: unknown): value is UserPermission {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.department === "string" &&
    PERMISSION_DEPARTMENT_IDS.has(p.department) &&
    typeof p.pageKey === "string" &&
    typeof p.operation === "string" &&
    !!ALLOWED_OPERATIONS_BY_PAGE_KEY[p.pageKey as PageKey]?.includes(p.operation as PageOperation)
  );
}


// ---- Permission keys -------------------------------------------------------
// Editors hold grants as "department:pageKey:operation" strings in a Set so
// toggling and comparing is O(1); these convert to/from the API row shape.

export function permissionKey(
  department: PermissionDepartment,
  pageKey: PageKey,
  operation: PageOperation,
): string {
  return `${department}:${pageKey}:${operation}`;
}

/** Every grantable key for a page, including its nested areas. */
export function allKeysForPage(department: PermissionDepartment, pageKey: PageKey): string[] {
  const page = PAGE_PERMISSION_SCHEMA[pageKey];
  if (!page) return [];
  return [
    ...page.operations.map((op) => permissionKey(department, pageKey, op.key)),
    ...(page.subcategories ?? []).flatMap((sub) =>
      sub.operations.map((op) => permissionKey(department, sub.key, op.key)),
    ),
  ];
}

export function allKeysForDepartment(department: PermissionDepartment): string[] {
  return PAGE_KEYS_BY_DEPARTMENT[department].flatMap((pageKey) => allKeysForPage(department, pageKey));
}

/** Everything grantable anywhere — what an administrator effectively has. */
export const ALL_PERMISSION_KEYS = new Set(
  PERMISSION_DEPARTMENTS.flatMap(({ id }) => allKeysForDepartment(id)),
);

/**
 * Cards that were open while Wage Lock was a nested permission can still send
 * the old key after the schema changes. Keep that stale client state usable by
 * mapping it to the equivalent direct Wages action before validation/save.
 */
function normalizeLegacyPermissionKey(key: string): string {
  const [department, pageKey, operation] = key.split(":");
  if (pageKey === "wage-lock" && operation === "update" && department) {
    return `${department}:wages:update`;
  }
  return key;
}

export function toPermissionKeys(permissions: UserPermission[]): Set<string> {
  return new Set(
    permissions.map((p) =>
      normalizeLegacyPermissionKey(permissionKey(p.department, p.pageKey, p.operation)),
    ),
  );
}

export function fromPermissionKeys(keys: Iterable<string>): UserPermission[] {
  return [...keys]
    .map(normalizeLegacyPermissionKey)
    .filter((key) => ALL_PERMISSION_KEYS.has(key))
    .map((key) => {
    const [department, pageKey, operation] = key.split(":") as [
      PermissionDepartment,
      PageKey,
      PageOperation,
    ];
    return { department, pageKey, operation };
    });
}

/** Counts only keys still grantable, so stale rows never inflate totals. */
export function countGrantable(keys: Iterable<string>): number {
  let count = 0;
  for (const key of keys) if (ALL_PERMISSION_KEYS.has(key)) count++;
  return count;
}
