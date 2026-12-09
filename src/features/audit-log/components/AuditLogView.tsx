"use client";

import { useEffect, useMemo, useState } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { addDays, format, startOfDay, subDays } from "date-fns";
import { AlertCircle, AlertTriangle, Eye, History, RotateCcw } from "lucide-react";
import { ModulePageHeader } from "@/components/ModulePageHeader";
import { DateRangePicker, type DateRangeValue } from "@/components/date-range-picker";
import { DataTable } from "@/components/ui/data-table/data-table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuditAlert } from "../hooks/useAuditAlert";
import { useAuditLog } from "../hooks/useAuditLog";
import type { AuditLogFilters, AuditLogRow } from "../types";
import { ACTION_OPTIONS, actionLabel, actionTone, changedByLabel, changesText } from "./audit-labels";
import { ChangesHoverCard } from "./ChangesHoverCard";
import { AuditEntryDialog } from "./AuditEntryDialog";
import { AuditPagination } from "./AuditPagination";

const ALL = "__all";

/** Debounces free-text filters so typing doesn't fire a request per key. */
function useDebounced<T>(value: T, ms = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function AuditLogView() {
  const [range, setRange] = useState<DateRangeValue>(() => ({ from: subDays(new Date(), 6), to: new Date() }));
  const [table, setTable] = useState(ALL);
  const [action, setAction] = useState(ALL);
  const [user, setUser] = useState("");
  const [recordId, setRecordId] = useState("");
  const [outsideApp, setOutsideApp] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const debouncedUser = useDebounced(user.trim());
  const debouncedRecordId = useDebounced(recordId.trim());

  // Local calendar days → UTC instants: [start of "from" day, start of the day after "to").
  const filters = useMemo<AuditLogFilters>(() => ({
    from: range.from ? startOfDay(range.from).toISOString() : undefined,
    to: range.to ? startOfDay(addDays(range.to, 1)).toISOString() : undefined,
    table: table === ALL ? undefined : table,
    action: action === ALL ? undefined : action,
    user: debouncedUser || undefined,
    recordId: debouncedRecordId || undefined,
    outsideApp: outsideApp || undefined,
  }), [range, table, action, debouncedUser, debouncedRecordId, outsideApp]);

  const { rows, page, pageSize, total, totalPages, loading, error, tables, goToPage, reload } = useAuditLog(filters);
  const { alert, markSeen } = useAuditAlert(true);

  const showOutsideAppChanges = () => {
    if (!alert) return;
    setRange({ from: new Date(alert.since), to: new Date() });
    setTable(ALL);
    setAction(ALL);
    setUser("");
    setRecordId("");
    setOutsideApp(true);
    markSeen();
  };

  const columns = useMemo<ColumnDef<AuditLogRow>[]>(() => [
    {
      accessorKey: "changedAt",
      header: "When",
      size: 150,
      cell: ({ row }) => (
        <span className="whitespace-nowrap tabular-nums text-slate-700">
          {format(new Date(row.original.changedAt), "dd MMM yyyy HH:mm:ss")}
        </span>
      ),
    },
    { accessorKey: "tableName", header: "Table", size: 190 },
    {
      accessorKey: "recordId",
      header: "Record",
      size: 150,
      cell: ({ row }) => <span className="font-mono text-[11px] text-slate-700">{row.original.recordId}</span>,
    },
    {
      accessorKey: "action",
      header: "Action",
      size: 150,
      cell: ({ row }) => (
        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${actionTone(row.original.action)}`}>
          {actionLabel(row.original.action)}
        </span>
      ),
    },
    {
      accessorKey: "userEmail",
      header: "Changed by",
      size: 220,
      cell: ({ row }) => {
        const label = changedByLabel(row.original);
        return <span className={`truncate ${label.outside ? "font-semibold text-amber-700" : "text-slate-700"}`}>{label.text}</span>;
      },
    },
    {
      id: "changes",
      header: "Changes",
      size: 380,
      enableSorting: false,
      cell: ({ row }) => <ChangesHoverCard row={row.original} />,
    },
    {
      id: "view",
      header: "",
      size: 70,
      enableSorting: false,
      cell: ({ row }) => (
        <Button size="sm" variant="outline" onClick={() => setOpenId(row.original.auditId)} aria-label="View details">
          <Eye className="size-3.5" />
        </Button>
      ),
    },
  ], []);

  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <ModulePageHeader
        eyebrow="Administration"
        title="Audit Log"
        detail="Every change to business data and every sign-in, newest first. Open a row to see what changed."
        icon={History}
      />

      <section className="flex flex-wrap items-end gap-3">
        <DateRangePicker value={range} onChange={setRange} triggerClassName="h-9 w-auto" />
        <Select value={table} onValueChange={(value) => setTable(value ?? ALL)}>
          <SelectTrigger className="h-9 w-52 text-xs" aria-label="Table">
            <SelectValue placeholder="All tables" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All tables</SelectItem>
            {tables.map((name) => (
              <SelectItem key={name} value={name}>{name === "Auth" ? "Sign-ins & passwords" : name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={action} onValueChange={(value) => setAction(value ?? ALL)}>
          <SelectTrigger className="h-9 w-48 text-xs" aria-label="Action">
            <SelectValue placeholder="All actions" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All actions</SelectItem>
            {ACTION_OPTIONS.map((value) => (
              <SelectItem key={value} value={value}>{actionLabel(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input className="h-9 w-56 text-xs" placeholder="User email contains…" value={user} onChange={(e) => setUser(e.target.value)} maxLength={256} />
        <Input className="h-9 w-40 text-xs" placeholder="Record id" value={recordId} onChange={(e) => setRecordId(e.target.value)} maxLength={100} />
        <label className="flex h-9 items-center gap-2 text-xs font-medium text-slate-700">
          <Checkbox checked={outsideApp} onCheckedChange={(checked) => setOutsideApp(checked === true)} />
          Changed outside the app only
        </label>
      </section>

      {alert && alert.outsideAppChanges > 0 && !outsideApp && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" />
            {alert.outsideAppChanges} new change{alert.outsideAppChanges === 1 ? " was" : "s were"} made directly in the database
            (not through the app) in the last {alert.windowDays} days.
          </span>
          <span className="flex shrink-0 gap-2">
            <Button size="sm" variant="outline" onClick={showOutsideAppChanges}>Show them</Button>
            <Button size="sm" variant="ghost" onClick={markSeen}>Mark as seen</Button>
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span className="flex items-center gap-2"><AlertCircle className="size-4" />{error}</span>
          <Button size="sm" variant="outline" onClick={() => reload()}><RotateCcw className="size-3.5" />Retry</Button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={rows}
        // Skeleton only on the first load; when paging, keep the old rows until the new ones arrive.
        isLoading={loading && rows.length === 0}
        fillViewport
        bottomGap={92}
        toolbarChildren={
          <Button size="sm" variant="outline" onClick={() => reload()} disabled={loading} aria-label="Refresh">
            <RotateCcw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        }
        csv={{
          filename: `audit-log-page-${page}`,
          columns: [
            { header: "When (UTC)", accessor: (r) => r.changedAt },
            { header: "Table", accessor: (r) => r.tableName },
            { header: "Record", accessor: (r) => r.recordId },
            { header: "Action", accessor: (r) => actionLabel(r.action) },
            { header: "Changed by", accessor: (r) => changedByLabel(r).text },
            { header: "Changes", accessor: (r) => changesText(r) },
            { header: "IP", accessor: (r) => r.ipAddress },
            { header: "Request id", accessor: (r) => r.requestId },
          ],
        }}
      />

      <AuditPagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={pageSize}
        disabled={loading}
        onPageChange={goToPage}
      />

      <AuditEntryDialog auditId={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}
