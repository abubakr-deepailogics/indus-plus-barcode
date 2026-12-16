"use client";

import { useState } from "react";
import {
  BarChart3,
  Check,
  ChevronRight,
  ClipboardList,
  Coins,
  Droplets,
  Eye,
  History,
  Layers,
  Paperclip,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  ScanLine,
  Scissors,
  Search,
  Trash2,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  allKeysForDepartment,
  allKeysForPage,
  PAGE_KEYS_BY_DEPARTMENT,
  PAGE_PERMISSION_SCHEMA,
  PERMISSION_DEPARTMENTS,
  permissionKey,
} from "@/features/auth/permissions-schema";
import type {
  PageKey,
  PageOperation,
  PermissionDepartment,
} from "@/features/auth/types";

const PAGE_ICONS: Record<PageKey, LucideIcon> = {
  "cut-planning": Layers,
  "cut-report": Scissors,
  "washing-cut-report": Droplets,
  "style-bulletin": ClipboardList,
  "style-bulletin-attachments": Paperclip,
  "coupon-generation": QrCode,
  "coupon-scanning": ScanLine,
  "coupon-tracing": Search,
  "coupon-tracing-unscan": RotateCcw,
  "rework-coupon": RotateCcw,
  reports: BarChart3,
  wages: Coins,
  "manage-users": Users,
  "audit-log": History,
};

const PAGE_DESCRIPTIONS: Record<PageKey, string> = {
  "cut-planning": "Plan marker rows per work order and generate bundles.",
  "cut-report": "View production cutting details.",
  "washing-cut-report": "View, enter, and remove Washing cut rows.",
  "style-bulletin": "View order operations and bulletin information.",
  "style-bulletin-attachments": "View and manage bulletin files.",
  "coupon-generation": "Create and print production coupons.",
  "coupon-scanning": "Record employee production scans.",
  "coupon-tracing": "Find coupons and manage coupon records.",
  "coupon-tracing-unscan": "Reverse coupon scans when permitted.",
  "rework-coupon": "Create coupons for rework bundles.",
  reports: "View production reports.",
  wages: "View and manage employee wage batches.",
  "manage-users": "Manage user accounts and access.",
  "audit-log": "See who changed which records, and sign-ins.",
};

const OPERATION_ICONS: Record<PageOperation, LucideIcon> = {
  read: Eye,
  create: Plus,
  update: Pencil,
  delete: Trash2,
};

// Every page shows all four actions in this fixed order so the grid reads the
// same everywhere; ones the page doesn't support render disabled. A page's
// schema label (e.g. "Add", "Unscan") overrides the default label here.
const STANDARD_OPERATIONS: { key: PageOperation; label: string }[] = [
  { key: "read", label: "View" },
  { key: "create", label: "Create" },
  { key: "update", label: "Edit" },
  { key: "delete", label: "Delete" },
];

const OPERATION_DESCRIPTIONS: Record<PageOperation, string> = {
  read: "Open this area and view its information.",
  create: "Add or create records in this area.",
  update: "Change existing information.",
  delete: "Remove records from this area.",
};

function matchesSearch(pageKey: PageKey, query: string): boolean {
  if (!query) return true;
  const page = PAGE_PERMISSION_SCHEMA[pageKey];
  if (!page) return false;
  const searchable = [
    page.label,
    PAGE_DESCRIPTIONS[pageKey],
    ...page.operations.map((operation) => operation.label),
    ...(page.subcategories ?? []).flatMap((subcategory) => [
      subcategory.label,
      ...subcategory.operations.map((operation) => operation.label),
    ]),
  ];
  return searchable.some((value) => value.toLowerCase().includes(query));
}

function operationDescription(
  pageKey: PageKey,
  operation: PageOperation,
): string {
  if (pageKey === "coupon-tracing-unscan" && operation === "create") {
    return "Reverse an eligible coupon scan. Wage-locked coupons stay protected.";
  }
  if (pageKey === "cut-planning") {
    if (operation === "create")
      return "Generate bundles from a saved cut number.";
    if (operation === "update")
      return "Add or change marker rows and save the plan.";
    if (operation === "delete") return "Remove marker rows from a saved plan.";
  }
  if (pageKey === "washing-cut-report" && operation === "delete") {
    return "Remove a saved cut row while keeping its audit history.";
  }
  if (pageKey === "wages" && operation === "update") {
    return "Lock or unlock a wage batch. Locked wages cannot be deleted.";
  }
  if (pageKey === "wages" && operation === "create") return "Create a new wage batch.";
  if (pageKey === "wages" && operation === "delete") return "Delete an unlocked wage batch.";
  return OPERATION_DESCRIPTIONS[operation];
}

/**
 * Department → page → action permission picker. Purely controlled: the caller
 * owns `granted` and applies `onChange(keys, checked)`; this only keeps its
 * own navigation state (department, page, search). Shared by the per-user
 * permissions dialog and the permission card editor.
 */
export function PermissionEditor({
  granted,
  onChange,
  disabled,
  banner,
}: {
  granted: Set<string>;
  onChange: (keys: string[], checked: boolean) => void;
  disabled: boolean;
  /** Optional notice above the page header (e.g. "admins have full access"). */
  banner?: React.ReactNode;
}) {
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState<PermissionDepartment>("sewing");
  const [selectedPage, setSelectedPage] = useState<PageKey>(
    PAGE_KEYS_BY_DEPARTMENT.sewing[0],
  );

  const departmentKeys = allKeysForDepartment(department);
  const departmentGranted = departmentKeys.filter((key) =>
    granted.has(key),
  ).length;
  const pages = PAGE_KEYS_BY_DEPARTMENT[department].filter((pageKey) =>
    matchesSearch(pageKey, search.trim().toLowerCase()),
  );
  const activePageKey = pages.includes(selectedPage) ? selectedPage : pages[0];
  const activePage = activePageKey
    ? PAGE_PERMISSION_SCHEMA[activePageKey]
    : undefined;
  const activeKeys = activePageKey
    ? allKeysForPage(department, activePageKey)
    : [];
  const activeGranted = activeKeys.filter((key) => granted.has(key)).length;
  const activeAll =
    activeKeys.length > 0 && activeGranted === activeKeys.length;
  const ActiveIcon = activePageKey ? PAGE_ICONS[activePageKey] : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside className="flex max-h-[230px] w-full shrink-0 flex-col border-b border-slate-200 bg-slate-50/80 md:max-h-none md:w-[276px] md:border-b-0 md:border-r">
        <div className="border-b border-slate-200 p-4">
          <label className="sr-only" htmlFor="permission-page-search">
            Search pages and actions
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <input
              id="permission-page-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search pages or actions"
              className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="mt-3 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            <span>{department} access</span>
            <span className="tabular-nums">
              {departmentGranted} / {departmentKeys.length}
            </span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-indigo-600 transition-[width]"
              style={{
                width: `${(departmentGranted / Math.max(departmentKeys.length, 1)) * 100}%`,
              }}
            />
          </div>
          <div className="mt-3 grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
            {PERMISSION_DEPARTMENTS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setDepartment(id);
                  setSelectedPage(PAGE_KEYS_BY_DEPARTMENT[id][0]);
                }}
                className={`rounded-md px-1 py-1.5 text-[10px] font-bold transition-colors ${
                  department === id
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <nav
          aria-label="Permission pages"
          className="flex min-h-0 flex-1 gap-1 overflow-x-auto p-2 md:flex-col md:overflow-x-hidden md:overflow-y-auto"
        >
          {pages.map((pageKey) => {
            const page = PAGE_PERMISSION_SCHEMA[pageKey];
            if (!page) return null;
            const keys = allKeysForPage(department, pageKey);
            const count = keys.filter((key) => granted.has(key)).length;
            const selected = activePageKey === pageKey;
            const Icon = PAGE_ICONS[pageKey];
            return (
              <button
                key={pageKey}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => setSelectedPage(pageKey)}
                className={`group flex min-w-[190px] items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors md:min-w-0 ${
                  selected
                    ? "border-indigo-200 bg-white text-indigo-800 shadow-sm"
                    : "border-transparent text-slate-600 hover:border-slate-200 hover:bg-white hover:text-slate-900"
                }`}
              >
                <span
                  className={`flex size-8 shrink-0 items-center justify-center rounded-md ${
                    selected
                      ? "bg-indigo-50 text-indigo-700"
                      : "bg-slate-100 text-slate-500 group-hover:bg-slate-50"
                  }`}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">
                    {page.label}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-slate-400 tabular-nums">
                    {count} of {keys.length} actions
                  </span>
                </span>
                <ChevronRight className="hidden size-3.5 shrink-0 text-slate-300 md:block" />
              </button>
            );
          })}
          {pages.length === 0 && (
            <div className="flex min-w-[220px] items-center gap-2 px-3 py-5 text-xs text-slate-500 md:min-w-0">
              <Search className="size-4 shrink-0 text-slate-400" />
              No matching pages or actions.
            </div>
          )}
        </nav>
      </aside>

      <section className="flex min-h-0 flex-1 flex-col bg-white">
        {!activePage || !activePageKey || !ActiveIcon ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="flex size-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <Search className="size-5" />
            </div>
            <h3 className="mt-3 text-sm font-semibold text-slate-900">
              Choose a page
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Clear the search to see all permission areas.
            </p>
          </div>
        ) : (
          <>
            <div className="shrink-0 border-b border-slate-200 px-5 py-4 sm:px-7">
              {banner}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 ring-1 ring-indigo-100">
                    <ActiveIcon className="size-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-950">
                      {activePage.label}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      {PAGE_DESCRIPTIONS[activePageKey]}
                    </p>
                  </div>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-600 tabular-nums">
                  {activeGranted} of {activeKeys.length} enabled
                </span>
              </div>

              <label className="mt-4 flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-3 transition-colors hover:border-indigo-200 hover:bg-indigo-50/40 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70">
                <span className="flex items-center gap-3">
                  <Checkbox
                    checked={activeAll}
                    indeterminate={activeGranted > 0 && !activeAll}
                    disabled={disabled}
                    onCheckedChange={(checked) =>
                      onChange(activeKeys, checked === true)
                    }
                  />
                  <span>
                    <span className="block text-xs font-semibold text-slate-800">
                      Grant all on this page
                    </span>
                    <span className="mt-0.5 block text-[10px] text-slate-500">
                      Includes nested areas such as attachments or unscan.
                    </span>
                  </span>
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {activeKeys.length} actions
                </span>
              </label>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
              <PermissionGroup
                title={`${activePage.label} actions`}
                department={department}
                pageKey={activePageKey}
                operations={activePage.operations}
                granted={granted}
                disabled={disabled}
                onChange={onChange}
              />
              {activePage.subcategories?.map((subcategory) => (
                <PermissionGroup
                  key={subcategory.key}
                  title={subcategory.label}
                  department={department}
                  pageKey={subcategory.key}
                  operations={subcategory.operations}
                  granted={granted}
                  disabled={disabled}
                  onChange={onChange}
                  nested
                />
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function PermissionGroup({
  title,
  department,
  pageKey,
  operations,
  granted,
  disabled,
  onChange,
  nested = false,
}: {
  title: string;
  department: PermissionDepartment;
  pageKey: PageKey;
  operations: { key: PageOperation; label: string }[];
  granted: Set<string>;
  disabled: boolean;
  onChange: (keys: string[], checked: boolean) => void;
  nested?: boolean;
}) {
  if (operations.length === 0) return null;
  return (
    <section className={nested ? "mt-7 border-t border-slate-200 pt-6" : ""}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-slate-900">{title}</h3>
          {nested && (
            <p className="mt-0.5 text-[10px] text-slate-500">
              Separate access for this part of the page.
            </p>
          )}
        </div>
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
          {operations.length} of {STANDARD_OPERATIONS.length} available
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {STANDARD_OPERATIONS.map((standard) => {
          const supported = operations.find(
            (operation) => operation.key === standard.key,
          );
          const key = permissionKey(department, pageKey, standard.key);
          return (
            <PermissionOption
              key={standard.key}
              pageKey={pageKey}
              operation={supported ?? standard}
              unavailable={!supported}
              checked={!!supported && granted.has(key)}
              disabled={disabled || !supported}
              onChange={(checked) => onChange([key], checked)}
            />
          );
        })}
      </div>
    </section>
  );
}

function PermissionOption({
  pageKey,
  operation,
  unavailable,
  checked,
  disabled,
  onChange,
}: {
  pageKey: PageKey;
  operation: { key: PageOperation; label: string };
  /** The page has no such action; shown greyed out for a consistent grid. */
  unavailable: boolean;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const Icon =
    pageKey === "coupon-tracing-unscan" && operation.key === "create"
      ? RotateCcw
      : OPERATION_ICONS[operation.key];
  return (
    <label
      title={
        unavailable ? "This action doesn't apply to this page." : undefined
      }
      className={`flex min-h-[82px] cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors has-[:disabled]:cursor-not-allowed ${
        unavailable
          ? "border-dashed border-slate-200 bg-slate-50/60 opacity-50"
          : checked
            ? "border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50/70 has-[:disabled]:opacity-70"
            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 has-[:disabled]:opacity-70"
      }`}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
        className="mt-0.5"
      />
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-md ${
          checked
            ? "bg-indigo-100 text-indigo-700"
            : "bg-slate-100 text-slate-500"
        }`}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-slate-900">
          {operation.label}
        </span>
        <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
          {unavailable
            ? "Not applicable to this page."
            : operationDescription(pageKey, operation.key)}
        </span>
      </span>
      {checked && <Check className="mt-0.5 size-4 shrink-0 text-indigo-600" />}
    </label>
  );
}
