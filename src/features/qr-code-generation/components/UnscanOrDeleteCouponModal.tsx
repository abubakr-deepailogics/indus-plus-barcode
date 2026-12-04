"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eraser,
  Loader2,
  Trash2,
  X,
} from "lucide-react";
import type { CouponDepartment } from "@/lib/department-classification";

export type CouponActionFilters = {
  workOrder: string;
  fromBundle: string;
  toBundle: string;
  opNo: string;
  section: string;
  isScanned: "" | "true" | "false";
  fromCut: string;
  toCut: string;
  employeeCode: string;
  employeeName: string;
  // yyyy-MM-dd scan-date bounds ("" = no bound), same as the tracing table.
  scannedFrom: string;
  scannedTo: string;
  couponCodes: string[];
};

// Which button opened the modal. Each one only ever runs its own route.
export type CouponAction = "unscan" | "delete";

interface UnscanOrDeleteResult {
  unscannedCount: number;
  deletedCount: number;
}

interface MatchCounts {
  totalCount: number;
  scannedCount: number;
  unscannedCount: number;
  workOrderCount: number;
}

interface UnscanOrDeleteCouponModalProps {
  action: CouponAction;
  filters: CouponActionFilters;
  department: CouponDepartment;
  onClose: () => void;
  onDone: () => void;
  submitUnscan: (
    filters: CouponActionFilters,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ unscannedCount: number }>;
  submitDelete: (
    filters: CouponActionFilters,
    onProgress: (done: number, total: number) => void,
  ) => Promise<{ deletedCount: number }>;
}

type Step = "checking" | "confirm" | "processing" | "success" | "error";

function filterEntries(filters: CouponActionFilters) {
  const entries: { label: string; value: string }[] = [];
  if (filters.couponCodes.length > 0) {
    entries.push({
      label: "Selected",
      value: `${filters.couponCodes.length} coupon${filters.couponCodes.length === 1 ? "" : "s"}`,
    });
    return entries;
  }
  if (filters.fromBundle.trim() || filters.toBundle.trim()) {
    entries.push({
      label: "Bundle",
      value: `${filters.fromBundle.trim() || "Start"} - ${filters.toBundle.trim() || "End"}`,
    });
  }
  if (filters.opNo.trim()) {
    entries.push({ label: "Operation", value: filters.opNo.trim() });
  }
  if (filters.fromCut.trim() || filters.toCut.trim()) {
    entries.push({
      label: "Cut",
      value: `${filters.fromCut.trim() || "Start"} - ${filters.toCut.trim() || "End"}`,
    });
  }
  if (filters.section)
    entries.push({ label: "Section", value: filters.section });
  if (filters.isScanned) {
    entries.push({
      label: "Status",
      value: filters.isScanned === "true" ? "Scanned" : "Not scanned",
    });
  }
  if (filters.employeeCode.trim()) {
    entries.push({
      label: "Operator",
      value: filters.employeeName.trim() || filters.employeeCode.trim(),
    });
  }
  if (filters.scannedFrom || filters.scannedTo) {
    const from = filters.scannedFrom || filters.scannedTo;
    const to = filters.scannedTo || filters.scannedFrom;
    entries.push({
      label: "Tenure",
      value: from === to ? from : `${from} - ${to}`,
    });
  }
  return entries;
}

export function UnscanOrDeleteCouponModal({
  action,
  filters,
  department,
  onClose,
  onDone,
  submitUnscan,
  submitDelete,
}: UnscanOrDeleteCouponModalProps) {
  const [step, setStep] = useState<Step>("checking");
  const [matchCounts, setMatchCounts] = useState<MatchCounts | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [result, setResult] = useState<UnscanOrDeleteResult | null>(null);

  const entries = useMemo(() => filterEntries(filters), [filters]);
  const hasFilters = entries.length > 0;

  useEffect(() => {
    if (step === "processing") return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [step, onClose]);

  useEffect(() => {
    let cancelled = false;
    const loadMatchCounts = async () => {
      setStep("checking");
      setErrorMessage("");
      setMatchCounts(null);
      try {
        const params = new URLSearchParams({
          workOrder: filters.workOrder,
          department,
          fromBundle: filters.fromBundle.trim(),
          toBundle: filters.toBundle.trim(),
          opNo: filters.opNo.trim(),
          section: filters.section,
          isScanned: filters.isScanned,
          fromCut: filters.fromCut.trim(),
          toCut: filters.toCut.trim(),
          employeeCode: filters.employeeCode.trim(),
          scannedFrom: filters.scannedFrom,
          scannedTo: filters.scannedTo,
        });
        if (filters.couponCodes.length > 0) {
          params.set("couponCodes", filters.couponCodes.join(","));
        }
        const res = await fetch(`/api/coupons/unscan-or-delete?${params}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          throw new Error(data.error || "No matching coupons found.");
        }
        setMatchCounts({
          totalCount: Number(data.totalCount) || 0,
          scannedCount: Number(data.scannedCount) || 0,
          unscannedCount: Number(data.unscannedCount) || 0,
          workOrderCount: Number(data.workOrderCount) || 0,
        });
        setStep("confirm");
      } catch (err) {
        if (cancelled) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to check matching coupons.",
        );
        setStep("error");
      }
    };
    loadMatchCounts();
    return () => {
      cancelled = true;
    };
  }, [filters, department]);

  // Same rules as the old single button, split by which button was pressed:
  //   Unscan → unscans the scanned matches (not-scanned ones are untouched).
  //   Delete → only when NONE of the matches is scanned; a scanned coupon
  //            must be unscanned first, exactly as before.
  // Anything else is blocked with a message and no action button.
  const confirmAction: "unscan" | "delete" | "unscan_then_delete" | null =
    matchCounts
      ? action === "unscan"
        ? matchCounts.scannedCount > 0
          ? matchCounts.unscannedCount > 0
            ? "unscan_then_delete"
            : "unscan"
          : null
        : matchCounts.unscannedCount > 0 && matchCounts.scannedCount === 0
          ? "delete"
          : null
      : null;
  const blockedMessage =
    matchCounts && !confirmAction
      ? action === "unscan"
        ? `None of the ${matchCounts.totalCount} matching coupon${matchCounts.totalCount === 1 ? " is" : "s are"} scanned, so there is nothing to unscan.`
        : matchCounts.scannedCount > 0
          ? `${matchCounts.scannedCount} of the ${matchCounts.totalCount} matching coupon${matchCounts.totalCount === 1 ? " is" : "s are"} still scanned. Scanned coupons cannot be deleted — unscan them first, then delete.`
          : "No matching coupons to delete."
      : "";

  const handleConfirm = async () => {
    if (!matchCounts || !confirmAction) return;
    setStep("processing");
    setProgress(null);
    setErrorMessage("");
    try {
      const onProgress = (done: number, total: number) =>
        setProgress({ done, total });
      let unscannedCount = 0;
      let deletedCount = 0;
      if (confirmAction === "delete") {
        const res = await submitDelete(filters, onProgress);
        deletedCount = res.deletedCount;
      } else {
        const res = await submitUnscan(filters, onProgress);
        unscannedCount = res.unscannedCount;
      }
      setResult({ unscannedCount, deletedCount });
      setStep("success");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to process coupon(s).",
      );
      setStep("error");
    }
  };

  return (
    <div
      className={`fixed inset-0 flex items-center justify-center z-50 p-4 backdrop-blur-sm ${
        step === "success" ? "bg-slate-900/10" : "bg-slate-950/40"
      }`}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200/80 max-w-[460px] w-full p-6 animate-scale-up">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-amber-50 text-amber-700">
              <Eraser className="w-4 h-4" />
            </span>
            <h3 className="text-sm font-semibold text-slate-950">
              {step === "success"
                ? "Done"
                : step === "error"
                  ? "Action Failed"
                  : action === "delete"
                    ? "Confirm Delete"
                    : "Confirm Unscan"}
            </h3>
          </div>
          {step !== "processing" && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-slate-50 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-col items-center text-center py-1">
          {step === "checking" && (
            <div className="flex flex-col items-center py-8">
              <Loader2 className="w-10 h-10 text-amber-600 animate-spin mb-4" />
              <h4 className="text-sm font-semibold text-slate-800">
                Checking matching coupons...
              </h4>
            </div>
          )}

          {step === "confirm" && matchCounts && confirmAction && (
            <div className="w-full flex flex-col items-center py-2">
              <AlertCircle className="w-12 h-12 text-amber-500 mb-4" />
              <h4 className="text-sm font-semibold text-slate-800 mb-2">
                Confirm this action
              </h4>

              <div className="w-full rounded-2xl border border-amber-200 bg-amber-50/60 p-3 mb-4 text-left">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-800 mb-2">
                  Active Scope
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {filters.workOrder ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700">
                      W/O: {filters.workOrder}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-bold text-red-700">
                      All work orders ({matchCounts.workOrderCount})
                    </span>
                  )}
                  {hasFilters ? (
                    entries.map((entry) => (
                      <span
                        key={`${entry.label}:${entry.value}`}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2 py-1 text-[10px] font-semibold text-amber-800"
                      >
                        {entry.label}: {entry.value}
                      </span>
                    ))
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white px-2 py-1 text-[10px] font-semibold text-red-700">
                      {filters.workOrder ? "Entire work order" : "Every coupon in this department"}
                    </span>
                  )}
                </div>
              </div>

              {!filters.workOrder && (
                <div className="mb-4 flex w-full items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-left text-xs font-semibold leading-relaxed text-red-700">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  {matchCounts.workOrderCount === 1 ? (
                    <span>
                      No work order is selected, so this searched every work
                      order. All matching coupons belong to{" "}
                      <strong>1 work order</strong>.
                    </span>
                  ) : (
                    <span>
                      No work order is selected. This applies to matching
                      coupons across{" "}
                      <strong>{matchCounts.workOrderCount} work orders</strong>
                      , not just one.
                    </span>
                  )}
                </div>
              )}

              <p className="text-sm text-slate-800 font-medium mb-5 text-left leading-relaxed">
                {confirmAction === "unscan" && (
                  <>
                    This will{" "}
                    <strong className="text-amber-700">
                      unscan {matchCounts.scannedCount} coupon
                      {matchCounts.scannedCount === 1 ? "" : "s"}
                    </strong>
                    .
                  </>
                )}
                {confirmAction === "delete" && (
                  <>
                    This will{" "}
                    <strong className="text-red-600">
                      delete {matchCounts.unscannedCount} coupon
                      {matchCounts.unscannedCount === 1 ? "" : "s"}
                    </strong>
                    . This cannot be undone from this screen.
                  </>
                )}
                {confirmAction === "unscan_then_delete" && (
                  <>
                    <strong className="text-slate-700">
                      {matchCounts.totalCount} coupons match
                    </strong>
                    :{" "}
                    <strong className="text-amber-700">
                      {matchCounts.scannedCount} scanned
                    </strong>
                    ,{" "}
                    <strong className="text-red-600">
                      {matchCounts.unscannedCount} not scanned
                    </strong>
                    . This will only unscan the scanned coupons; the not
                    scanned ones are left as they are.
                  </>
                )}
              </p>

              <div className="flex gap-2 w-full">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 bg-white border border-slate-200 text-slate-600 px-4 py-2.5 rounded-xl text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  className={`flex-1 flex items-center justify-center gap-1.5 text-white px-4 py-2.5 rounded-xl text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                    confirmAction === "delete"
                      ? "bg-red-600 hover:bg-red-700"
                      : "bg-amber-600 hover:bg-amber-700"
                  }`}
                >
                  {confirmAction === "delete" ? (
                    <>
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </>
                  ) : (
                    <>
                      <Eraser className="w-3.5 h-3.5" />
                      Unscan
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {step === "confirm" && matchCounts && !confirmAction && (
            <div className="w-full flex flex-col items-center py-2">
              <AlertCircle className="w-12 h-12 text-red-500 mb-4" />
              <h4 className="text-sm font-semibold text-slate-800 mb-2">
                {action === "delete" ? "Cannot delete" : "Nothing to unscan"}
              </h4>
              <p className="text-sm text-slate-800 font-medium mb-5 text-left leading-relaxed">
                {blockedMessage}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full bg-white border border-slate-200 text-slate-600 px-4 py-2.5 rounded-xl text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          )}

          {step === "processing" && (
            <div className="flex flex-col items-center py-4 w-full">
              <Loader2 className="w-10 h-10 text-amber-600 animate-spin mb-4" />
              <h4 className="text-sm font-semibold text-slate-800 mb-1">
                Processing {progress?.total ?? matchCounts?.totalCount ?? 0}{" "}
                Coupons...
              </h4>
              {progress && progress.total > 0 && (
                <div className="w-full mt-3 mb-1">
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-amber-600 transition-all duration-200"
                      style={{
                        width: `${Math.min(100, (progress.done / progress.total) * 100)}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 font-semibold mt-1.5">
                    {progress.done} of {progress.total} coupons processed
                  </p>
                </div>
              )}
            </div>
          )}

          {step === "success" && result && (
            <div className="w-full flex flex-col items-center py-2">
              <CheckCircle2 className="w-12 h-12 text-emerald-500 mb-4" />
              <h4 className="text-sm font-semibold text-slate-800 mb-1">
                {result.unscannedCount + result.deletedCount} Coupon
                {result.unscannedCount + result.deletedCount === 1
                  ? ""
                  : "s"}{" "}
                Processed
              </h4>
              <p className="text-sm text-slate-800 font-medium mb-5">
                {result.unscannedCount > 0 && (
                  <>
                    <strong>{result.unscannedCount}</strong> unscanned
                    {result.deletedCount > 0 ? ", " : "."}
                  </>
                )}
                {result.deletedCount > 0 && (
                  <>
                    <strong>{result.deletedCount}</strong> deleted.
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={onDone}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-semibold transition-all shadow-xs cursor-pointer"
              >
                Done
              </button>
            </div>
          )}

          {step === "error" && (
            <div className="w-full flex flex-col items-center py-2">
              <AlertCircle className="w-12 h-12 text-red-500 mb-4" />
              <h4 className="text-sm font-semibold text-slate-800 mb-1">
                Could Not Process Coupons
              </h4>
              <div className="bg-red-50/50 border border-red-100 rounded-xl p-3 text-left w-full mb-5 max-h-[120px] overflow-y-auto">
                <p className="text-[11px] text-red-600 font-semibold leading-relaxed">
                  {errorMessage}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full bg-white border border-slate-200 text-slate-600 px-4 py-2.5 rounded-xl text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
