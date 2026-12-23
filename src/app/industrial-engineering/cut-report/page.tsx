"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from "react";
import {
  Search,
  AlertCircle,
  Info,
  Database,
  Paperclip,
  Printer,
  Trash2,
  BadgeCheck,
  CheckCircle2,
  Loader2,
  Undo2,
} from "lucide-react";
// import type { PageSetupConfig } from "@/features/barcode-generation/types";
// import { PageSetupModal } from "@/features/barcode-generation/components/PageSetupModal";
import { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "@/components/ui/data-table/data-table";
import { DataTableColumnHeader } from "@/components/ui/data-table/column-header";
import { ModulePageHeader } from "@/components/ModulePageHeader";
import type {
  PageSetupConfig,
  QrCodeStyleData,
} from "@/features/qr-code-generation/types";
import { useGenerateCouponPdf } from "@/features/qr-code-generation/hooks/useGenerateCouponPdf";
import { PageSetupModal } from "@/features/qr-code-generation/components/PageSetupModal";
import { useWorkOrderParam } from "@/lib/use-work-order-param";
import { printPdf } from "@/lib/print";
import { classifyDepartment } from "@/lib/department-classification";
import { compareSectionOrder } from "@/lib/section-order";
import {
  WorkOrderSearchModal,
  type WorkOrderSearchRow,
} from "@/components/work-order-search-modal";
import { RequirePermission } from "@/features/auth/components/RequirePermission";
import { useAuth } from "@/features/auth/context/auth-context";
import { MultiSelect } from "@/components/ui/multi-select";
import { CutDetailSourceBadge } from "@/components/cut-detail-source-badge";
import type { CutDetailSource } from "@/features/cut-planning/types";
import { reportClientError } from "@/lib/logger/client";
import { formatBundleDisplayId } from "@/lib/bundle-id";

interface CutDetailRow {
  RowId: number;
  DisplayRowId?: number;
  Sale_Order_No?: string;
  Customer_Name?: string;
  Work_Order?: string;
  Order_Qty_After_Add?: number;
  Inseam?: number;
  Size?: number;
  Color?: string;
  Fabric_Code_Main_Body?: string;
  Wash?: string;
  Cut?: string | number;
  Bundle_Id?: string | number;
  Bundle_Qty?: number;
  ActiveCouponCount?: number;
  // Only approved bundles are listed in (and accepted by) Coupon Generation.
  IsApproved?: boolean;
  Shade?: string;
  Shrinkage?: string;
  // Generated (Cut Planning) bundles only; indusPlus cut detail has none.
  Marker_No?: string | null;
}

interface StyleBulletinRow {
  RowId: number;
  Sale_Order_No?: string;
  Customer_Name?: string;
  Order_No?: string;
  Operation_Code?: string;
  Operation_Name?: string;
  Section?: string;
  Operation_Sequence?: number;
  Machine_Type?: string;
  SkillLevel?: string | number;
  // Department for this operation, looked up from S_OperationsCatalog by
  // Operation Code (see styleBulletinByFilter in src/lib/db.ts). This is
  // the only source used for department classification — NOT Section
  // (a floor-layout subdivision) and NOT Operation_Name text-matching.
  Department?: string;
  Piece_Rate?: number;
  Smv_Sam?: number;
  First_Operation_Section_Wise?: number;
  Last_Operation_Section_Wise?: number;
}

function TableSkeleton({ columnsCount }: { columnsCount: number }) {
  const rows = Array.from({ length: 5 });
  return (
    <div className="bg-white border border-[#e2e8f0] rounded-2xl shadow-sm overflow-hidden animate-pulse">
      <div className="border-b border-[#e2e8f0] px-5 py-4 bg-[#fafafa]">
        <div className="h-4 bg-slate-200 rounded w-1/4 mb-2"></div>
        <div className="h-3 bg-slate-200 rounded w-1/3"></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-max">
          <thead className="bg-[#f8fafc] border-b border-[#e2e8f0]">
            <tr>
              {Array.from({ length: columnsCount }).map((_, i) => (
                <th key={i} className="px-4 py-3">
                  <div className="h-3 bg-slate-200 rounded w-16"></div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f1f5f9]">
            {rows.map((_, rowIndex) => (
              <tr key={rowIndex}>
                {Array.from({ length: columnsCount }).map((_, colIndex) => (
                  <td key={colIndex} className="px-4 py-4">
                    <div className="h-3 bg-slate-100 rounded w-full"></div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Compact read-only metadata field shown inline beside the page title.
function HeaderField({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string | number;
  emphasis?: boolean;
}) {
  return (
    <div className="min-w-0">
      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </span>
      <span
        title={String(value || "")}
        className={`mt-1 block h-8 truncate rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs ${emphasis ? "font-bold text-indigo-700" : "font-semibold text-slate-700"}`}
      >
        {value || "—"}
      </span>
    </div>
  );
}

export default function OpenOrderPage() {
  const [bundlePendingDeletion, setBundlePendingDeletion] =
    useState<CutDetailRow | null>(null);
  const [deletingBundleRowId, setDeletingBundleRowId] = useState<number | null>(null);
  const [bundleDeleteError, setBundleDeleteError] = useState("");
  const [cutPendingDeletion, setCutPendingDeletion] = useState<string[] | null>(null);
  const [selectedCuts, setSelectedCuts] = useState<string[]>([]);
  const [deletingCutNo, setDeletingCutNo] = useState<string | null>(null);
  const [cutDeleteError, setCutDeleteError] = useState("");
  const { user } = useAuth();
  // One confirm flow for both directions; action picks approve vs unapprove.
  const [pendingApproval, setPendingApproval] = useState<
    | ({ action: "approve" | "unapprove" } & (
        | { type: "bundle"; row: CutDetailRow }
        | { type: "cut"; cutNos: string[] }
      ))
    | null
  >(null);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState("");

  const cutReportColumns = useMemo<ColumnDef<CutDetailRow>[]>(
    () => [
      {
        accessorKey: "DisplayRowId",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Row ID"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-semibold text-slate-900">
            {row.original.DisplayRowId ?? row.original.RowId}
          </span>
        ),
        footer: ({ table }) => (
          <div className="text-slate-800">
            Total: {table.getFilteredRowModel().rows.length}
          </div>
        ),
        size: 60,
      },
      {
        accessorKey: "Cut",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Cut"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-semibold text-indigo-600">
            {row.original.Cut}
          </span>
        ),
        footer: ({ table }) => {
          const uniqueCuts = new Set(
            table
              .getFilteredRowModel()
              .rows.map((row) => row.original.Cut)
              .filter((cut) => cut !== undefined && cut !== null),
          );
          return (
            <div className="text-indigo-600">Total: {uniqueCuts.size}</div>
          );
        },
        size: 70,
      },
      {
        accessorKey: "Bundle_Id",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Bundle ID"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-mono">{formatBundleDisplayId(row.original.Work_Order, row.original.Bundle_Id)}</span>
        ),
        size: 110,
      },
      {
        accessorKey: "Bundle_Qty",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Bundle Qty"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-bold">{row.original.Bundle_Qty}</span>
        ),
        footer: ({ table }) => {
          const total = table.getFilteredRowModel().rows.reduce((sum, row) => {
            return sum + (row.original.Bundle_Qty ?? 0);
          }, 0);
          return (
            <div className="text-slate-800">Total: {total}</div>
          );
        },
        size: 90,
      },
      {
        accessorKey: "Inseam",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Inseam"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => <span>{row.original.Inseam}</span>,
        size: 70,
      },
      {
        accessorKey: "Size",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Size"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-bold">{row.original.Size}</span>
        ),
        size: 70,
      },
      {
        accessorKey: "Color",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Color"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="text-slate-700">{row.original.Color}</span>
        ),
        size: 100,
      },
      {
        accessorKey: "Shade",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Shade"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-bold text-indigo-600">
            {row.original.Shade}
          </span>
        ),
        size: 70,
      },
      {
        accessorKey: "Shrinkage",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Shrinkage"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-mono">{row.original.Shrinkage}</span>
        ),
        size: 80,
      },
      {
        accessorKey: "Marker_No",
        meta: { align: "center" },
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Marker No"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-mono">{row.original.Marker_No}</span>
        ),
        size: 90,
      },
      {
        id: "actions",
        meta: { align: "center" },
        header: "Actions",
        cell: ({ row }) => (
          <div className="inline-flex items-center gap-1">
          {row.original.IsApproved ? (
            <>
              {/* Status tag: approved bundles are already in Coupon Generation. */}
              <span
                title="Approved: available in Coupon Generation"
                className="inline-flex h-7 w-[5.5rem] items-center justify-center gap-1 text-[11px] font-semibold text-emerald-700"
              >
                <BadgeCheck className="size-3.5" />
                Approved
              </span>
              <button
                type="button"
                aria-label={`Unapprove bundle ${formatBundleDisplayId(row.original.Work_Order, row.original.Bundle_Id) || row.original.RowId}`}
                title={
                  Number(row.original.ActiveCouponCount) > 0
                    ? "Coupons have been generated for this bundle. Delete them first, then unapprove."
                    : "Unapprove bundle"
                }
                disabled={Number(row.original.ActiveCouponCount) > 0}
                onClick={() => {
                  setApproveError("");
                  setPendingApproval({ action: "unapprove", type: "bundle", row: row.original });
                }}
                className="inline-flex size-8 items-center justify-center rounded-lg text-amber-600 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Undo2 className="size-4" />
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={`Approve bundle ${formatBundleDisplayId(row.original.Work_Order, row.original.Bundle_Id) || row.original.RowId}`}
              title="Approve bundle for Coupon Generation"
              onClick={() => {
                setApproveError("");
                setPendingApproval({ action: "approve", type: "bundle", row: row.original });
              }}
              className="inline-flex h-7 w-[5.5rem] items-center justify-center gap-1 rounded-lg bg-emerald-600 text-[11px] font-semibold text-white shadow-sm hover:bg-emerald-700"
            >
              <CheckCircle2 className="size-3.5" />
              Approve
            </button>
          )}
          {/* Approved bundles must be unapproved before they can be deleted. */}
          {!row.original.IsApproved && (
          <button
            type="button"
            aria-label={`Delete bundle ${formatBundleDisplayId(row.original.Work_Order, row.original.Bundle_Id) || row.original.RowId}`}
            title="Delete bundle"
            disabled={deletingBundleRowId === row.original.RowId}
            onClick={() => {
              setBundleDeleteError("");
              setBundlePendingDeletion(row.original);
            }}
            className="inline-flex size-8 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="size-4" />
          </button>
          )}
          </div>
        ),
        enableSorting: false,
        enableHiding: false,
        size: 176,
      },
    ],
    [deletingBundleRowId],
  );

  const [activeSearchQuery, setActiveSearchQuery] = useState("");
  const [showWorkOrderModal, setShowWorkOrderModal] = useState(false);
  const activeTab = "cut_report";

  // Shared Work Order search: seeds this page's search from the global/URL
  // Work Order (set by Style Bulletin, Coupon Generation or Coupon Tracing)
  // on mount, and propagates a search committed here to the other pages.
  const { setWorkOrder } = useWorkOrderParam(
    useCallback((wo: string) => {
      setActiveSearchQuery(wo);
    }, []),
  );
  const commitSearch = useCallback(
    (value: string) => {
      setActiveSearchQuery(value);
      setWorkOrder(value);
    },
    [setWorkOrder],
  );
  const fetchWorkOrderRows = useCallback(
    async (filters: {
      workOrder: string;
      customer: string;
      saleOrderNo: string;
    }): Promise<WorkOrderSearchRow[]> => {
      const params = new URLSearchParams();
      if (filters.workOrder) params.set("work_order", filters.workOrder);
      if (filters.customer) params.set("customer", filters.customer);
      if (filters.saleOrderNo) params.set("sale_order_no", filters.saleOrderNo);
      const res = await fetch(
        `/api/open-order/work-orders?${params.toString()}`,
      );
      return res.ok ? res.json() : [];
    },
    [],
  );
  const [cutDetails, setCutDetails] = useState<CutDetailRow[]>([]);
  const [cutDetailSource, setCutDetailSource] = useState<CutDetailSource | null>(null);
  // Approve/Delete act on Cut Planning's generated bundles only; indusPlus
  // rows are read-only here.
  const hasGeneratedBundles = cutDetailSource === "cut-planning";
  const visibleCutReportColumns = useMemo(
    () =>
      hasGeneratedBundles
        ? cutReportColumns
        : cutReportColumns.filter((column) => column.id !== "actions" && column.id !== "Marker_No"),
    [cutReportColumns, hasGeneratedBundles],
  );
  const generatedCuts = useMemo(
    () => [...new Set(cutDetails.map((row) => String(row.Cut ?? "").trim()).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true })),
    [cutDetails],
  );
  const selectedCutSet = useMemo(
    () => new Set(selectedCuts.map((cutNo) => cutNo.toLocaleLowerCase())),
    [selectedCuts],
  );
  const inSelectedCuts = (row: CutDetailRow) =>
    selectedCutSet.has(String(row.Cut ?? "").trim().toLocaleLowerCase());
  const selectedCutUnapprovedCount = useMemo(
    () => cutDetails.filter((row) => inSelectedCuts(row) && !row.IsApproved).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cutDetails, selectedCutSet],
  );
  const selectedCutApprovedCount = useMemo(
    () => cutDetails.filter((row) => inSelectedCuts(row) && row.IsApproved).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cutDetails, selectedCutSet],
  );
  const selectedCutHasActiveCoupons = useMemo(
    () => cutDetails.some((row) => inSelectedCuts(row) && Number(row.ActiveCouponCount) > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cutDetails, selectedCutSet],
  );
  const hasSelectedCuts = selectedCuts.length > 0;
  const cutListLabel = (cutNos: string[]) =>
    cutNos.length === 1 ? `Cut ${cutNos[0]}` : `${cutNos.length} Cuts (${cutNos.join(", ")})`;
  const [styleBulletins, setStyleBulletins] = useState<StyleBulletinRow[]>([]);
  // Operations to include in coupon generation — defaults to "all" (set
  // whenever a fresh style bulletin loads, see the fetch effect below) so
  // existing behavior (generate for every operation) is unchanged unless
  // the user deliberately unchecks some.
  const [selectedOpRowIds, setSelectedOpRowIds] = useState<Set<number>>(
    new Set(),
  );
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<
    "all" | "cutting" | "washing" | "sewing" | "finishing"
  >("all");
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [selectedMachines, setSelectedMachines] = useState<string[]>([]);
  const [sectionDropdownOpen, setSectionDropdownOpen] = useState(false);
  const [machineDropdownOpen, setMachineDropdownOpen] = useState(false);

  const sectionRef = useRef<HTMLDivElement>(null);
  const machineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        sectionRef.current &&
        !sectionRef.current.contains(event.target as Node)
      ) {
        setSectionDropdownOpen(false);
      }
      if (
        machineRef.current &&
        !machineRef.current.contains(event.target as Node)
      ) {
        setMachineDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const getDepartment = (row: StyleBulletinRow) => classifyDepartment(row);

  const uniqueSections = useMemo(() => {
    const sections = styleBulletins
      .map((row) => row.Section)
      .filter(Boolean) as string[];
    return Array.from(new Set(sections)).sort(compareSectionOrder);
  }, [styleBulletins]);

  const uniqueMachines = useMemo(() => {
    const machines = styleBulletins
      .map((row) => row.Machine_Type)
      .filter(Boolean) as string[];
    return Array.from(new Set(machines));
  }, [styleBulletins]);

  const filteredStyleBulletins = useMemo(() => {
    let result = styleBulletins;

    if (selectedDeptFilter !== "all") {
      result = result.filter(
        (row) => getDepartment(row) === selectedDeptFilter,
      );
    }

    if (selectedSections.length > 0) {
      result = result.filter(
        (row) => row.Section && selectedSections.includes(row.Section),
      );
    }

    if (selectedMachines.length > 0) {
      result = result.filter(
        (row) =>
          row.Machine_Type && selectedMachines.includes(row.Machine_Type),
      );
    }

    return result;
  }, [styleBulletins, selectedDeptFilter, selectedSections, selectedMachines]);

  const [isLoading, setIsLoading] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [hasSearched, setHasSearched] = useState(false);

  const [showPageSetupModal, setShowPageSetupModal] = useState(false);
  const [pageSetup, setPageSetup] = useState<PageSetupConfig>({
    size: "Legal",
    source: "Automatically Select",
    orientation: "Portrait",
    margins: { left: 0.166, right: 0.166, top: 0.53, bottom: 0.166 },
    gridFormat: "3x10",
    layout: "same-line",
  });

  // Dynamic Input States for Style Bulletin Metadata
  const [description, setDescription] = useState("");
  const [styleDescription, setStyleDescription] = useState("");
  const [styleCategory, setStyleCategory] = useState("");
  const [smdNo, setSmdNo] = useState("");
  const [finalSmdNo, setFinalSmdNo] = useState("");
  const [target, setTarget] = useState("");
  const [targetUnitMin, setTargetUnitMin] = useState("");
  const [startTime, setStartTime] = useState("");
  const [pocSam, setPocSam] = useState("");
  const [pocPieceRate, setPocPieceRate] = useState("");
  const [headReqd, setHeadReqd] = useState("");
  const [totalSam, setTotalSam] = useState("");
  const [totalRate, setTotalRate] = useState("");
  const [appDate, setAppDate] = useState("");
  const [appBy, setAppBy] = useState("");
  const [status, setStatus] = useState("Approved");
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState("");
  const [saveErrorMsg, setSaveErrorMsg] = useState("");

  // State and refs for Style Bulletin attachments
  const [rowAttachments, setRowAttachments] = useState<
    Record<number, { name: string; url: string; type: string }>
  >({});
  const [activeRowIdForUpload, setActiveRowIdForUpload] = useState<
    number | null
  >(null);
  const [previewFile, setPreviewFile] = useState<{
    name: string;
    url: string;
    type: string;
    rowId: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!previewFile) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPreviewFile(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [previewFile]);

  const styleBulletinColumns = useMemo<ColumnDef<StyleBulletinRow>[]>(
    () => [
      {
        id: "select",
        header: () => (
          <input
            type="checkbox"
            checked={
              filteredStyleBulletins.length > 0 &&
              filteredStyleBulletins.every((row) =>
                selectedOpRowIds.has(row.RowId),
              )
            }
            onChange={(e) => {
              setSelectedOpRowIds((prev) => {
                const next = new Set(prev);
                for (const row of filteredStyleBulletins) {
                  if (e.target.checked) next.add(row.RowId);
                  else next.delete(row.RowId);
                }
                return next;
              });
            }}
            className="w-3.5 h-3.5 rounded border-slate-300 text-[#4f46e5] focus:ring-[#4f46e5]/10 focus:ring-offset-0 cursor-pointer"
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={selectedOpRowIds.has(row.original.RowId)}
            onChange={(e) => {
              setSelectedOpRowIds((prev) => {
                const next = new Set(prev);
                if (e.target.checked) next.add(row.original.RowId);
                else next.delete(row.original.RowId);
                return next;
              });
            }}
            className="w-3.5 h-3.5 rounded border-slate-300 text-[#4f46e5] focus:ring-[#4f46e5]/10 focus:ring-offset-0 cursor-pointer"
          />
        ),
        size: 40,
      },
      {
        accessorKey: "RowId",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Row ID"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-semibold text-slate-900">
            {row.original.RowId}
          </span>
        ),
        footer: () => (
          <span className="font-bold text-slate-800 uppercase text-[10px] tracking-wider">
            Total
          </span>
        ),
        size: 60,
      },
      {
        accessorKey: "Operation_Code",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Op Code"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-mono text-purple-600">
            {row.original.Operation_Code}
          </span>
        ),
        size: 85,
      },
      {
        accessorKey: "Operation_Name",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Op Name"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="font-medium text-slate-700">
            {row.original.Operation_Name}
          </span>
        ),
        size: 180,
      },
      {
        accessorKey: "Section",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Section"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <span className="text-slate-500">{row.original.Section}</span>
        ),
        size: 100,
      },
      {
        accessorKey: "Operation_Sequence",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Sequence"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <div className="text-center font-bold text-slate-700">
            {row.original.Operation_Sequence}
          </div>
        ),
        size: 80,
      },
      {
        accessorKey: "Machine_Type",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Machine Type"
            onFilterClick={() => {}}
          />
        ),
        size: 110,
      },
      {
        accessorKey: "SkillLevel",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Skill Level"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <div className="text-center font-semibold text-slate-600">
            {row.original.SkillLevel ?? "-"}
          </div>
        ),
        size: 90,
      },
      {
        accessorKey: "Piece_Rate",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="Piece Rate"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <div className="text-right font-semibold">
            {row.original.Piece_Rate}
          </div>
        ),
        footer: ({ table }) => {
          const total = table.getFilteredRowModel().rows.reduce((sum, row) => {
            const val = row.original.Piece_Rate;
            return sum + (val ?? 0);
          }, 0);
          return (
            <div className="text-right font-bold text-slate-700">
              {total.toFixed(4)}
            </div>
          );
        },
        size: 90,
      },
      {
        accessorKey: "Smv_Sam",
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title="SMV / SAM"
            onFilterClick={() => {}}
          />
        ),
        cell: ({ row }) => (
          <div className="text-right font-semibold text-purple-600">
            {row.original.Smv_Sam}
          </div>
        ),
        footer: ({ table }) => {
          const total = table.getFilteredRowModel().rows.reduce((sum, row) => {
            const val = row.original.Smv_Sam;
            return sum + (val ?? 0);
          }, 0);
          return (
            <div className="text-right font-bold text-purple-600">
              {total.toFixed(2)}
            </div>
          );
        },
        size: 90,
      },
    ],
    [rowAttachments, selectedOpRowIds, filteredStyleBulletins],
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && activeRowIdForUpload !== null) {
      const url = URL.createObjectURL(file);
      setRowAttachments((prev) => ({
        ...prev,
        [activeRowIdForUpload]: {
          name: file.name,
          url: url,
          type: file.type,
        },
      }));
      if (previewFile && previewFile.rowId === activeRowIdForUpload) {
        setPreviewFile({
          name: file.name,
          url: url,
          type: file.type,
          rowId: activeRowIdForUpload,
        });
      }
    }
    e.target.value = "";
    setActiveRowIdForUpload(null);
  };

  const handleSaveMetadata = async () => {
    const workOrder = cutDetails[0]?.Work_Order || activeSearchQuery;
    if (!workOrder) {
      setSaveErrorMsg("No active Work Order to save.");
      return;
    }

    setIsSaving(true);
    setSaveSuccessMsg("");
    setSaveErrorMsg("");

    try {
      const response = await fetch("/api/open-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workOrder,
          description,
          styleDescription,
          styleCategory,
          smdNo,
          finalSmdNo,
          target,
          targetUnitMin,
          startTime,
          pocSam,
          pocPieceRate,
          headReqd,
          appDate,
          appBy,
          status,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to save bulletin details.");
      }

      setSaveSuccessMsg("Bulletin details saved successfully.");
      setTimeout(() => setSaveSuccessMsg(""), 4000);
    } catch (err: any) {
      reportClientError("Save error:", err);
      setSaveErrorMsg(err.message || "Failed to save details.");
      setTimeout(() => setSaveErrorMsg(""), 5000);
    } finally {
      setIsSaving(false);
    }
  };

  // Fetch data from API only when the active (committed) search query
  // changes — typing alone must not refetch/replace the table.
  useEffect(() => {
    setSelectedDeptFilter("all");
    setSelectedSections([]);
    setSelectedMachines([]);
    setSelectedOpRowIds(new Set());

    // Clear/reset all input fields when activeSearchQuery changes or is empty
    setDescription("");
    setStyleDescription("");
    setStyleCategory("");
    setSmdNo("");
    setFinalSmdNo("");
    setTarget("");
    setTargetUnitMin("");
    setStartTime("");
    setPocSam("");
    setPocPieceRate("");
    setHeadReqd("");
    setTotalSam("");
    setTotalRate("");
    setAppDate("");
    setAppBy("");
    setStatus("Approved");
    setRowAttachments({});
    setPreviewFile(null);
    setCutDetailSource(null);
    setSelectedCuts([]);

    if (!activeSearchQuery) {
      setCutDetails([]);
      setStyleBulletins([]);
      setHasSearched(false);
      return;
    }

    const fetchData = async () => {
      setIsLoading(true);
      setErrorMsg("");
      setHasSearched(true);
      try {
        const response = await fetch(
          `/api/open-order?work_order=${encodeURIComponent(activeSearchQuery)}&department=sewing&t=${Date.now()}`,
        );
        if (!response.ok) {
          const errData = await response.json();
          throw new Error(
            errData?.error || "Failed to fetch data from the server.",
          );
        }
        const data = await response.json();
        setCutDetails(data.cutDetails || []);
        setCutDetailSource(data.cutDetailSource ?? null);
        setStyleBulletins(data.styleBulletins || []);
        // Do not pre-select any operations.
        setSelectedOpRowIds(new Set());

        // Compute and set totalSam & totalRate
        const computedSam = (data.styleBulletins || []).reduce(
          (acc: number, curr: any) => acc + (curr.Smv_Sam ?? 0),
          0,
        );
        const computedRate = (data.styleBulletins || []).reduce(
          (acc: number, curr: any) => acc + (curr.Piece_Rate ?? 0),
          0,
        );
        setTotalSam(computedSam.toFixed(2));
        setTotalRate(computedRate.toFixed(4));

        if (data.metadata) {
          setDescription(data.metadata.Description || "");
          setStyleDescription(data.metadata.Style_Description || "");
          setStyleCategory(data.metadata.Style_Category || "");
          setSmdNo(data.metadata.Smd_No || "");
          setFinalSmdNo(data.metadata.Final_Smd_No || "");
          setTarget(data.metadata.Target || "");
          setTargetUnitMin(data.metadata.Target_Unit_Min || "");
          setStartTime(data.metadata.Start_Time || "");
          setPocSam(data.metadata.Poc_Sam || "");
          setPocPieceRate(data.metadata.Poc_Piece_Rate || "");
          setHeadReqd(data.metadata.Head_Reqd || "");
          setAppDate(data.metadata.App_Date || "");
          setAppBy(data.metadata.App_By || "");
          setStatus(data.metadata.Status || "Approved");
        }
      } catch (err: unknown) {
        reportClientError("Fetch error:", err);
        const msg =
          err instanceof Error ? err.message : "An unexpected error occurred.";
        setErrorMsg(msg);
      } finally {
        setIsLoading(false);
      }
    };

    fetchData();
  }, [activeSearchQuery]);

  const activeRecordsCount =
    activeTab === "cut_report" ? cutDetails.length : styleBulletins.length;

  // Dynamically derive style bulletin metadata from fetched style bulletins and cut details
  const styleBulletinMetadata = useMemo(() => {
    // Sewing Cut Report is driven by generated bundles. Its Order Qty must
    // therefore move with every newly generated bundle, rather than keeping
    // the first Cut Planning row's transaction count.
    const generatedBundleQty = cutDetails.reduce(
      (acc, curr) => acc + (curr.Bundle_Qty ?? 0),
      0,
    );
    const planQty = generatedBundleQty || cutDetails[0]?.Order_Qty_After_Add || 0;

    return {
      amNo: cutDetails[0]?.Work_Order || activeSearchQuery || "",
      customer: cutDetails[0]?.Customer_Name || "",
      styleCode: styleBulletins[0]?.Sale_Order_No || "",
      planQty: String(planQty || ""),
      totalOperations: styleBulletins.length,
    };
  }, [styleBulletins, cutDetails, activeSearchQuery]);

  const isSkeletonActive = isLoading || isTransitioning;
  const reportWorkOrder = cutDetails[0]?.Work_Order || activeSearchQuery;
  const [printingReport, setPrintingReport] = useState<"cor-sheet" | "bundling-tickets" | null>(null);
  // printPdf's onLoad fires once the PDF route responds (success or error),
  // which is when the browser print dialog takes over.
  const printReport = (report: "cor-sheet" | "bundling-tickets") => {
    setPrintingReport(report);
    printPdf(
      `/api/cut-planning/reports/${report}?work_order=${encodeURIComponent(reportWorkOrder)}`,
      () => setPrintingReport(null),
    );
  };

  // Build the coupon-printable style data for the searched work order from
  // the already-fetched cut detail (bundles) and style bulletin (operations).
  const activeStyle: QrCodeStyleData | null = useMemo(() => {
    if (!activeSearchQuery || cutDetails.length === 0) return null;
    const orderCuts = cutDetails;

    const bundles = orderCuts.map((row) => ({
      id: row.RowId,
      cutNo: String(row.Cut ?? "0"),
      line: "1",
      bundleNo: String(row.Bundle_Id ?? row.RowId),
      inseam: String(row.Inseam ?? ""),
      size: String(row.Size ?? ""),
      pcs: row.Bundle_Qty ?? 0,
      sel: true,
      code: row.Color ?? "",
    }));

    const operations = styleBulletins
      .filter((row) => selectedOpRowIds.has(row.RowId))
      .slice()
      .sort((a, b) => (a.Operation_Sequence ?? 0) - (b.Operation_Sequence ?? 0))
      .map((row) => ({
        id: row.RowId,
        section: row.Section ?? "",
        seqNo: String(row.Operation_Sequence ?? ""),
        opNo: row.Operation_Code ?? "",
        operationName: row.Operation_Name ?? "",
        smv: String(row.Smv_Sam ?? ""),
        rate: String(row.Piece_Rate ?? ""),
        skills: "",
        lastOpSection: row.Last_Operation_Section_Wise === 1,
      }));

    return {
      workOrder: orderCuts[0].Work_Order ?? activeSearchQuery,
      saleOrderNo: orderCuts[0].Sale_Order_No ?? "",
      customer: orderCuts[0].Customer_Name ?? "",
      // No real style code in this data source — leave blank rather than
      // mislabeling the work order as a style code (see QrCodeCard "St").
      styleCode: "",
      generateBy: "",
      generateDatetime: "",
      totalWash: "",
      generatedCoupons: "",
      balance: "",
      generatedBundle: "",
      notes: "",
      remarks: "",
      reworkQtyMain: "",
      reworkQtyBundle: "",
      subTotal: "",
      total: "",
      operations,
      bundles,
    };
  }, [activeSearchQuery, cutDetails, styleBulletins, selectedOpRowIds]);

  const {
    handleGenerateCoupons,
    generatingCoupons,
    handleDownloadPdf: downloadPdf,
    generatingPdf,
    couponCount,
  } = useGenerateCouponPdf(
    activeStyle ?? {
      workOrder: "",
      saleOrderNo: "",
      styleCode: "",
      bundles: [],
      operations: [],
    },
  );
  const handleGeneratePdf = async () => {
    await downloadPdf(pageSetup.layout);
    setShowPageSetupModal(false);
  };

  const handleDeleteBundle = async () => {
    const bundle = bundlePendingDeletion;
    const workOrder = bundle?.Work_Order || activeSearchQuery;
    if (!bundle || !workOrder) {
      setBundleDeleteError("No active Work Order was found for this bundle.");
      return;
    }

    setDeletingBundleRowId(bundle.RowId);
    setBundleDeleteError("");
    try {
      const response = await fetch("/api/open-order/bundles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workOrder, reportRowId: bundle.RowId }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || "Unable to delete this Cut Report bundle.");
      }
      setCutDetails((rows) => rows.filter((row) => row.RowId !== bundle.RowId));
      setBundlePendingDeletion(null);
    } catch (error) {
      setBundleDeleteError(
        error instanceof Error ? error.message : "Unable to delete this Cut Report bundle.",
      );
    } finally {
      setDeletingBundleRowId(null);
    }
  };

  const handleDeleteCut = async () => {
    const cutNos = cutPendingDeletion;
    if (!cutNos?.length || !activeSearchQuery) {
      setCutDeleteError("No active Work Order or Cut was found.");
      return;
    }

    setDeletingCutNo(cutNos.join(", "));
    setCutDeleteError("");
    try {
      // One all-or-nothing request: if any Cut can't be deleted, none are.
      const response = await fetch("/api/open-order/bundles", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workOrder: activeSearchQuery, cutNos }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Unable to delete the generated cuts.");
      }
      const deletedSet = new Set(cutNos.map((cutNo) => cutNo.toLocaleLowerCase()));
      setCutDetails((rows) =>
        rows.filter((row) => !deletedSet.has(String(row.Cut ?? "").trim().toLocaleLowerCase())),
      );
      setSelectedCuts([]);
      setCutPendingDeletion(null);
    } catch (error) {
      setCutDeleteError(
        error instanceof Error ? error.message : "Unable to delete the generated cuts.",
      );
    } finally {
      setDeletingCutNo(null);
    }
  };

  const handleApprove = async () => {
    const approval = pendingApproval;
    const workOrder =
      (approval?.type === "bundle" && approval.row.Work_Order) || activeSearchQuery;
    if (!approval || !workOrder) {
      setApproveError("No active Work Order was found.");
      return;
    }

    const isUnapprove = approval.action === "unapprove";
    const failureMessage = isUnapprove ? "Unable to unapprove." : "Unable to approve.";
    setApproving(true);
    setApproveError("");
    try {
      // One request, one transaction: every selected Cut changes or none does.
      const response = await fetch("/api/open-order/bundles", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workOrder,
          ...(isUnapprove
            ? { action: "unapprove" }
            : { approvedBy: user?.email || user?.displayName || "" }),
          ...(approval.type === "bundle"
            ? { reportRowId: approval.row.RowId }
            : { cutNos: approval.cutNos }),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || failureMessage);
      }
      const affectedCuts =
        approval.type === "cut"
          ? new Set(approval.cutNos.map((cutNo) => cutNo.toLocaleLowerCase()))
          : null;
      setCutDetails((rows) =>
        rows.map((row) =>
          (approval.type === "bundle"
            ? row.RowId === approval.row.RowId
            : affectedCuts?.has(String(row.Cut ?? "").trim().toLocaleLowerCase()))
            ? { ...row, IsApproved: !isUnapprove }
            : row,
        ),
      );
      setPendingApproval(null);
    } catch (error) {
      setApproveError(error instanceof Error ? error.message : failureMessage);
    } finally {
      setApproving(false);
    }
  };

  return (
    <RequirePermission pageKey="cut-report">
      <div className="no-print mx-auto flex w-full max-w-[1500px] flex-col gap-5 text-xs text-slate-700 animate-fade-in pb-6">
        <ModulePageHeader
          eyebrow="Production / Cutting"
          title="Cut Report"
          icon={Database}
          accent="indigo"
          compact
          actions={
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(3,10rem)] xl:grid-cols-[repeat(6,10rem)]">
              <div className="min-w-0">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Work Order
                </span>
                <button
                  type="button"
                  onClick={() => setShowWorkOrderModal(true)}
                  className="relative mt-1 w-full cursor-pointer text-left"
                >
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <span className="block h-8 w-full truncate rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs font-semibold text-slate-900 shadow-2xs transition-all hover:border-indigo-500">
                    {cutDetails[0]?.Work_Order ||
                      activeSearchQuery ||
                      "Search W/O..."}
                  </span>
                </button>
              </div>
              <HeaderField label="Sale Order No" value={cutDetails[0]?.Sale_Order_No || ""} />
              <HeaderField label="Customer" value={cutDetails[0]?.Customer_Name || ""} />
              <HeaderField label="Order Qty" value={styleBulletinMetadata.planQty} emphasis />
              <HeaderField label="Fabric Code" value={cutDetails[0]?.Fabric_Code_Main_Body || ""} />
              <HeaderField label="Wash" value={cutDetails[0]?.Wash || ""} />
            </div>
          }
        />

        {/* Main Results / Table Block */}
        {errorMsg ? (
          <div className="flex items-start gap-3 rounded-lg border border-rose-200 border-l-4 border-l-rose-500 bg-rose-50 p-5 text-rose-900 animate-fade-in">
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-sm">Database Error</h4>
              <p className="mt-1 text-xs text-red-700">{errorMsg}</p>
            </div>
          </div>
        ) : isSkeletonActive ? (
          <TableSkeleton columnsCount={15} />
        ) : !hasSearched ? (
          <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-slate-300 bg-white p-12 text-center shadow-sm animate-fade-in">
            <div className="flex size-12 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
              <Database className="w-6 h-6" />
            </div>
            <div className="max-w-md">
              <h3 className="text-sm font-bold text-[#0f172a]">
                Ready to Search
              </h3>
              <p className="text-xs text-[#64748b] mt-1">
                Please enter a Work Order number in the W/O field above (for
                example,{" "}
                <code className="bg-[#f1f5f9] px-1.5 py-0.5 rounded font-mono text-[#4f46e5]">
                  W/O-003355
                </code>
                ) to retrieve details from the database.
              </p>
            </div>
          </div>
        ) : activeRecordsCount === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-slate-300 bg-white p-12 text-center shadow-sm animate-fade-in">
            <div className="flex size-12 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
              <Info className="w-6 h-6" />
            </div>
            <div className="max-w-md">
              <h3 className="text-sm font-bold text-[#0f172a]">
                No Records Found
              </h3>
              <p className="text-xs text-[#64748b] mt-1">
                We couldn&apos;t find any records for work order{" "}
                <strong className="text-slate-800">
                  `{activeSearchQuery}`
                </strong>{" "}
                in the Cut Detail table.
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4 animate-fade-in">
            {/* DataTable Component */}
            <DataTable
              columns={visibleCutReportColumns}
              data={cutDetails}
              fillViewport
              csv={{
                filename: `cut-report-${cutDetails[0]?.Work_Order || activeSearchQuery || "export"}`,
                columns: [
                  { header: "Row ID", accessor: (row) => row.DisplayRowId ?? row.RowId },
                  { header: "Cut", accessor: (row) => row.Cut },
                  { header: "Bundle ID", accessor: (row) => formatBundleDisplayId(row.Work_Order || activeSearchQuery, row.Bundle_Id) },
                  { header: "Bundle Qty", accessor: (row) => row.Bundle_Qty },
                  { header: "Inseam", accessor: (row) => row.Inseam },
                  { header: "Size", accessor: (row) => row.Size },
                  { header: "Color", accessor: (row) => row.Color },
                  { header: "Shade", accessor: (row) => row.Shade },
                  { header: "Shrinkage", accessor: (row) => row.Shrinkage },
                  ...(hasGeneratedBundles ? [{ header: "Marker No", accessor: (row: CutDetailRow) => row.Marker_No }] : []),
                ],
              }}
              toolbarRightChildren={
                cutDetailSource && <CutDetailSourceBadge source={cutDetailSource} />
              }
              toolbarChildren={
                <>
                  {hasGeneratedBundles && (
                    <>
                      <MultiSelect
                        ariaLabel="Choose Cuts to approve or delete all of their bundles"
                        placeholder="Choose Cuts…"
                        value={selectedCuts}
                        onChange={setSelectedCuts}
                        options={generatedCuts.map((cutNo) => ({ value: cutNo, label: `Cut ${cutNo}` }))}
                      />
                      <button
                        type="button"
                        disabled={!hasSelectedCuts || deletingCutNo !== null}
                        onClick={() => {
                          setCutDeleteError("");
                          setCutPendingDeletion(selectedCuts);
                        }}
                        className="bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Cut{selectedCuts.length > 1 ? "s" : ""}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!hasSelectedCuts || selectedCutUnapprovedCount === 0 || approving}
                        title={
                          hasSelectedCuts && selectedCutUnapprovedCount === 0
                            ? "Every bundle in the selected Cuts is already approved"
                            : undefined
                        }
                        onClick={() => {
                          setApproveError("");
                          setPendingApproval({ action: "approve", type: "cut", cutNos: selectedCuts });
                        }}
                        className="bg-white border border-emerald-200 hover:bg-emerald-50 text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve Cut{selectedCuts.length > 1 ? "s" : ""}</span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          !hasSelectedCuts ||
                          selectedCutApprovedCount === 0 ||
                          selectedCutHasActiveCoupons ||
                          approving
                        }
                        title={
                          !hasSelectedCuts
                            ? undefined
                            : selectedCutApprovedCount === 0
                              ? "No bundle in the selected Cuts is approved"
                              : selectedCutHasActiveCoupons
                                ? "Coupons have been generated for a selected Cut. Delete them first, then unapprove."
                                : undefined
                        }
                        onClick={() => {
                          setApproveError("");
                          setPendingApproval({ action: "unapprove", type: "cut", cutNos: selectedCuts });
                        }}
                        className="bg-white border border-amber-200 hover:bg-amber-50 text-amber-700 disabled:cursor-not-allowed disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                      >
                        <Undo2 className="w-3.5 h-3.5" />
                        <span>Unapprove Cut{selectedCuts.length > 1 ? "s" : ""}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => window.print()}
                    disabled={cutDetails.length === 0}
                    className="bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#334155] disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printReport("cor-sheet")}
                    disabled={cutDetails.length === 0 || !reportWorkOrder || printingReport !== null}
                    className="bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#334155] disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                  >
                    {printingReport === "cor-sheet" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Printer className="w-3.5 h-3.5" />
                    )}
                    <span>{printingReport === "cor-sheet" ? "Generating COR…" : "COR Sheet"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printReport("bundling-tickets")}
                    disabled={cutDetails.length === 0 || !reportWorkOrder || printingReport !== null}
                    className="bg-white border border-[#e2e8f0] hover:bg-slate-50 text-[#334155] disabled:opacity-50 py-1.5 px-3 rounded-xl font-bold transition-all shadow-sm cursor-pointer text-xs flex items-center justify-center gap-1.5"
                  >
                    {printingReport === "bundling-tickets" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Printer className="w-3.5 h-3.5" />
                    )}
                    <span>{printingReport === "bundling-tickets" ? "Generating tickets…" : "Bundling Tickets"}</span>
                  </button>
                </>
              }
            />
          </div>
        )}
      </div>

      {showPageSetupModal && activeStyle && (
        <PageSetupModal
          pageSetup={pageSetup}
          onPageSetupChange={setPageSetup}
          onClose={() => setShowPageSetupModal(false)}
          onGeneratePdf={handleGeneratePdf}
          generatingPdf={generatingPdf}
        />
      )}

      {bundlePendingDeletion && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-bundle-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="delete-bundle-title" className="text-base font-bold text-slate-900">
              Delete generated bundle?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Bundle <strong>{formatBundleDisplayId(bundlePendingDeletion.Work_Order || activeSearchQuery, bundlePendingDeletion.Bundle_Id)}</strong> from Cut{" "}
              <strong>{bundlePendingDeletion.Cut}</strong> will be removed from the Cut Report.
              Its planning allocation will be released. The cut can be edited again only if
              no other generated bundle still uses it.
            </p>
            {Number(bundlePendingDeletion.ActiveCouponCount) > 0 && (
              <p className="mt-2 text-sm text-amber-700">
                Coupons exist for this bundle. Delete them first, then delete the bundle.
              </p>
            )}
            {bundleDeleteError && (
              <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
                {bundleDeleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={deletingBundleRowId !== null}
                onClick={() => {
                  setBundlePendingDeletion(null);
                  setBundleDeleteError("");
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  Number(bundlePendingDeletion.ActiveCouponCount) > 0 ||
                  deletingBundleRowId !== null
                }
                onClick={handleDeleteBundle}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingBundleRowId !== null ? "Deleting…" : "Delete bundle"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingApproval && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approve-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="approve-title" className="text-base font-bold text-slate-900">
              {pendingApproval.action === "unapprove"
                ? pendingApproval.type === "bundle"
                  ? "Unapprove bundle?"
                  : `Unapprove all bundles for ${cutListLabel(pendingApproval.cutNos)}?`
                : pendingApproval.type === "bundle"
                  ? "Approve generated bundle?"
                  : `Approve all bundles for ${cutListLabel(pendingApproval.cutNos)}?`}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {pendingApproval.action === "unapprove" ? (
                <>
                  {pendingApproval.type === "bundle" ? (
                    <>
                      Bundle <strong>{formatBundleDisplayId(pendingApproval.row.Work_Order || activeSearchQuery, pendingApproval.row.Bundle_Id)}</strong> from Cut{" "}
                      <strong>{pendingApproval.row.Cut}</strong> will be removed from Coupon
                      Generation.
                    </>
                  ) : (
                    <>
                      {selectedCutApprovedCount} approved bundle
                      {selectedCutApprovedCount === 1 ? "" : "s"} in the selected Cut{pendingApproval.cutNos.length === 1 ? "" : "s"} will be removed from
                      Coupon Generation.
                    </>
                  )}{" "}
                  If no bundle of this Work Order stays approved, Coupon Generation switches back
                  to indus-plus data.
                </>
              ) : pendingApproval.type === "bundle" ? (
                <>
                  Bundle <strong>{formatBundleDisplayId(pendingApproval.row.Work_Order || activeSearchQuery, pendingApproval.row.Bundle_Id)}</strong> from Cut{" "}
                  <strong>{pendingApproval.row.Cut}</strong> will become available in Coupon
                  Generation.
                </>
              ) : (
                <>
                  {selectedCutUnapprovedCount} unapproved bundle
                  {selectedCutUnapprovedCount === 1 ? "" : "s"} in the selected Cut{pendingApproval.cutNos.length === 1 ? "" : "s"} will become available
                  in Coupon Generation.
                </>
              )}
            </p>
            {approveError && (
              <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
                {approveError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={approving}
                onClick={() => {
                  setPendingApproval(null);
                  setApproveError("");
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={approving}
                onClick={handleApprove}
                className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 ${
                  pendingApproval.action === "unapprove"
                    ? "bg-amber-600 hover:bg-amber-700"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {pendingApproval.action === "unapprove"
                  ? approving
                    ? "Unapproving…"
                    : pendingApproval.type === "bundle"
                      ? "Unapprove bundle"
                      : "Unapprove Cut"
                  : approving
                    ? "Approving…"
                    : pendingApproval.type === "bundle"
                      ? "Approve bundle"
                      : "Approve Cut"}
              </button>
            </div>
          </div>
        </div>
      )}

      {cutPendingDeletion && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-cut-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="delete-cut-title" className="text-base font-bold text-slate-900">
              Delete all bundles for {cutListLabel(cutPendingDeletion)}?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This deletes every active generated bundle for {cutPendingDeletion.length === 1 ? "this Cut" : "each selected Cut"} and releases
              their planning allocations.
            </p>
            {selectedCutHasActiveCoupons && (
              <p className="mt-2 text-sm text-amber-700">
                Coupons exist for one or more bundles in the selected Cuts. Delete them first, then delete the bundles.
              </p>
            )}
            {cutDeleteError && (
              <p className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
                {cutDeleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={deletingCutNo !== null}
                onClick={() => {
                  setCutPendingDeletion(null);
                  setCutDeleteError("");
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedCutHasActiveCoupons || deletingCutNo !== null}
                onClick={handleDeleteCut}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingCutNo !== null ? "Deleting…" : "Delete all bundles"}
              </button>
            </div>
          </div>
        </div>
      )}

      <WorkOrderSearchModal
        open={showWorkOrderModal}
        onClose={() => setShowWorkOrderModal(false)}
        onSelect={(row) => {
          commitSearch(row.workOrder);
          setShowWorkOrderModal(false);
        }}
        fetchRows={fetchWorkOrderRows}
      />

      {/* Hidden file input for Attachment upload */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
        accept="image/*,video/*,application/pdf"
      />

      {/* Attachment Preview Modal */}
      {previewFile && (
        <div className="fixed inset-0 bg-[#0f172a]/60 backdrop-blur-sm z-[999] flex items-center justify-center p-4 animate-fade-in no-print">
          <div className="bg-white border border-[#e2e8f0] rounded-2xl max-w-2xl w-full shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-[#e2e8f0] px-5 py-4 bg-[#fafafa]">
              <div className="flex items-center gap-2">
                <Paperclip className="w-4 h-4 text-[#4f46e5]" />
                <h3 className="font-bold text-slate-800 text-sm truncate max-w-sm sm:max-w-md">
                  {previewFile.name}
                </h3>
              </div>
              <button
                onClick={() => setPreviewFile(null)}
                className="text-slate-400 hover:text-slate-600 font-bold transition-all text-sm cursor-pointer p-1.5 hover:bg-slate-100 rounded-xl"
              >
                ✕
              </button>
            </div>

            {/* Modal Body / Preview Content */}
            <div className="flex-grow p-6 overflow-y-auto flex items-center justify-center bg-slate-50 min-h-[300px]">
              {previewFile.type.startsWith("image/") ? (
                <img
                  src={previewFile.url}
                  alt={previewFile.name}
                  className="max-w-full max-h-[50vh] object-contain rounded-lg shadow-sm"
                />
              ) : previewFile.type.startsWith("video/") ? (
                <video
                  src={previewFile.url}
                  controls
                  className="max-w-full max-h-[50vh] rounded-lg shadow-sm animate-fade-in"
                />
              ) : previewFile.type === "application/pdf" ? (
                <iframe
                  src={previewFile.url}
                  title={previewFile.name}
                  className="w-full h-[50vh] rounded-lg border border-[#e2e8f0]"
                />
              ) : (
                <div className="text-center p-8">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 flex items-center justify-center mx-auto mb-3">
                    <Paperclip className="w-6 h-6 text-indigo-600" />
                  </div>
                  <p className="text-xs font-semibold text-slate-700 mb-1">
                    No preview available for this file type
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {previewFile.type || "Unknown file type"}
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div className="border-t border-[#e2e8f0] px-5 py-4 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <button
                onClick={() => {
                  setRowAttachments((prev) => {
                    const next = { ...prev };
                    delete next[previewFile.rowId];
                    return next;
                  });
                  setPreviewFile(null);
                }}
                className="px-4 py-2 border border-red-200 text-red-600 hover:bg-red-50 rounded-xl font-bold text-xs transition-all cursor-pointer text-center"
              >
                Remove Attachment
              </button>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setActiveRowIdForUpload(previewFile.rowId);
                    fileInputRef.current?.click();
                  }}
                  className="px-4 py-2 border border-[#e2e8f0] text-slate-700 hover:bg-[#f8fafc] rounded-xl font-bold text-xs transition-all cursor-pointer text-center"
                >
                  Replace File
                </button>
                <a
                  href={previewFile.url}
                  download={previewFile.name}
                  className="px-4 py-2 bg-[#4f46e5] hover:bg-[#4338ca] text-white rounded-xl font-bold text-xs transition-all cursor-pointer text-center flex items-center justify-center gap-1.5"
                >
                  <span>Download</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Print styles */}
      <style>{`
        @media print {
          body {
            background: white !important;
            color: black !important;
          }
          .no-print {
            display: none !important;
          }
          .print-only {
            display: block !important;
          }
          @page {
            size: A4 portrait;
            margin: 1cm 1cm 1cm 1cm;
          }
          .print-container {
            width: 100%;
            font-family: Arial, sans-serif;
            color: black;
          }
          .print-header-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 10px;
            border: 1.5px solid #000;
          }
          .print-header-table td {
            padding: 4px 8px;
            border: 1px solid #000;
            vertical-align: top;
            font-size: 10px;
            line-height: 1.4;
          }
          .print-ops-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 5px;
            border: 1px solid #000;
          }
          .print-ops-table th, .print-ops-table td {
            border: 1px solid #000;
            padding: 3.5px 5px;
            font-size: 8.5px;
            text-align: left;
          }
          .print-ops-table th {
            background-color: #e2e8f0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            font-weight: bold;
            text-transform: uppercase;
            font-size: 8px;
          }
          .print-ops-table td.text-center, .print-ops-table th.text-center {
            text-align: center;
          }
          .print-ops-table td.text-right, .print-ops-table th.text-right {
            text-align: right;
          }
          .print-totals-row td {
            font-weight: bold;
            background-color: #f1f5f9 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
        }
        @media screen {
          .print-only {
            display: none !important;
          }
        }
      `}</style>

      {/* PRINT ONLY PREVIEW CONTAINER */}
      <div className="print-only print-container">
        <h2 className="text-center font-extrabold text-sm uppercase tracking-wide mb-3 border-b-2 border-black pb-2">
          Cut Report Preview for Indus Plus Pvt Limited
        </h2>

        <table className="print-header-table">
          <tbody>
            <tr>
              <td style={{ width: "35%" }}>
                <div className="flex flex-col gap-1">
                  <div>
                    <strong>WORK ORDER:</strong>{" "}
                    {cutDetails[0]?.Work_Order || activeSearchQuery || ""}
                  </div>
                  <div>
                    <strong>SALE ORDER NO:</strong>{" "}
                    {cutDetails[0]?.Sale_Order_No || ""}
                  </div>
                </div>
              </td>
              <td style={{ width: "30%" }}>
                <div className="flex flex-col gap-1">
                  <div>
                    <strong>CUSTOMER:</strong>{" "}
                    {cutDetails[0]?.Customer_Name || ""}
                  </div>
                  <div>
                    <strong>ORDER QTY:</strong>{" "}
                    {styleBulletinMetadata.planQty}
                  </div>
                </div>
              </td>
              <td style={{ width: "35%" }}>
                <div className="flex flex-col gap-1">
                  <div>
                    <strong>FABRIC CODE:</strong>{" "}
                    {cutDetails[0]?.Fabric_Code_Main_Body || ""}
                  </div>
                  <div>
                    <strong>WASH:</strong> {cutDetails[0]?.Wash || ""}
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <table className="print-ops-table">
          <thead>
            <tr>
              <th className="text-center w-12">ROW ID</th>
              <th className="text-center w-12">CUT</th>
              <th>BUNDLE ID</th>
              <th className="text-right w-20">BUNDLE QTY</th>
              <th className="text-center w-16">INSEAM</th>
              <th className="text-center w-16">SIZE</th>
              <th>COLOR</th>
              <th className="text-center w-16">SHADE</th>
              <th className="text-center w-20">SHRINKAGE</th>
              {hasGeneratedBundles && <th className="text-center w-20">MARKER NO</th>}
            </tr>
          </thead>
          <tbody>
            {cutDetails.map((row) => (
              <tr key={row.RowId}>
                <td className="text-center">{row.RowId}</td>
                <td className="text-center">{row.Cut}</td>
                <td className="font-mono">{formatBundleDisplayId(row.Work_Order || activeSearchQuery, row.Bundle_Id)}</td>
                <td className="text-right font-bold">{row.Bundle_Qty}</td>
                <td className="text-center">{row.Inseam ?? "NULL"}</td>
                <td className="text-center font-bold">{row.Size}</td>
                <td>{row.Color}</td>
                <td className="text-center font-bold">{row.Shade}</td>
                <td className="text-center font-mono">{row.Shrinkage}</td>
                {hasGeneratedBundles && <td className="text-center font-mono">{row.Marker_No}</td>}
              </tr>
            ))}
            <tr className="print-totals-row">
              <td colSpan={3} className="text-right uppercase">
                Total Qty
              </td>
              <td className="text-right">
                {cutDetails.reduce(
                  (sum, row) => sum + (row.Bundle_Qty ?? 0),
                  0,
                )}
              </td>
              <td colSpan={hasGeneratedBundles ? 6 : 5}></td>
            </tr>
          </tbody>
        </table>
      </div>
    </RequirePermission>
  );
}
