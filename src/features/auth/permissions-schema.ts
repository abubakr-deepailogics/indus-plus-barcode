import type { PageKey, PageOperation, PermissionDepartment } from "@/features/auth/types";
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

// Single source of truth for the permission departments (editor tabs + API
// validation). Planning isn't a production department, just the /planning
// section, so it lives here rather than in DepartmentKey.
export const PERMISSION_DEPARTMENTS: { id: PermissionDepartment; label: string }[] = [
  { id: "sewing", label: "Sewing" },
  { id: "washing", label: "Washing" },
  { id: "finishing", label: "Finishing" },
  { id: "planning", label: "Planning" },
];

// Which department's grants apply to a page. Planning pages always use
// Planning grants; GDP has no managed pages yet, so it keeps using the legacy
// Sewing grants.
export function permissionDepartmentFor(
  pageKey: PageKey,
  department: DepartmentKey,
): PermissionDepartment {
  if (PLANNING_PAGE_KEYS.includes(pageKey)) return "planning";
  return department === "gdp" ? "sewing" : department;
}

// A permission editor should only offer pages the selected department can
// actually open. Planning pages appear only under Planning; the standalone
// Washing Cut Report is not yet routed in the department application.
const DEPARTMENT_PAGE_KEYS = PAGE_KEYS.filter(
  (pageKey) => !PLANNING_PAGE_KEYS.includes(pageKey) && pageKey !== "washing-cut-report",
);
export const PAGE_KEYS_BY_DEPARTMENT: Record<PermissionDepartment, PageKey[]> = {
  sewing: DEPARTMENT_PAGE_KEYS,
  washing: DEPARTMENT_PAGE_KEYS,
  finishing: DEPARTMENT_PAGE_KEYS,
  planning: PLANNING_PAGE_KEYS,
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
