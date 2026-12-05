"use client";

import { useMemo } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buildMetricDetails } from "../services/metric-details";
import { WORK_ORDER_DETAIL_LIMIT } from "../constants";
import type { DashboardInsights, DashboardMetric, WorkOrderInsight } from "../types";

const number = new Intl.NumberFormat();
const departmentColors = { sewing: "#b11016", washing: "#d65a5e", finishing: "#e8a1a4" } as const;

function percent(value: number, total: number) {
  return total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
}

const totalScanned = (r: WorkOrderInsight) => Math.max(0, r.generatedCoupons - r.pendingCoupons);

type ColumnKey = "total" | "totalScanned" | "tenureScanned" | "pending";

// Pending is all-time (IsScanned = 0), so all-time scanned = total − pending;
// scannedCoupons only counts scans inside the selected tenure.
const columns: { key: ColumnKey; label: string; value: (row: WorkOrderInsight) => number }[] = [
  { key: "total", label: "Total", value: (r) => r.generatedCoupons },
  { key: "totalScanned", label: "Total scanned", value: totalScanned },
  { key: "tenureScanned", label: "Scanned in tenure", value: (r) => r.scannedCoupons },
  { key: "pending", label: "Pending", value: (r) => r.pendingCoupons },
];

// Which work-order column the open card is about — highlighted in the table.
const focusColumn: Record<DashboardMetric, ColumnKey> = {
  total: "total",
  scanned: "tenureScanned",
  completed: "totalScanned",
  pending: "pending",
};

export function MetricDetailsDialog({
  metric,
  data,
  value,
  onClose,
}: {
  metric: DashboardMetric | null;
  data: DashboardInsights;
  value: number;
  onClose: () => void;
}) {
  const details = useMemo(() => (metric ? buildMetricDetails(metric, data) : null), [metric, data]);
  const capped = (data.workOrderDetails?.length ?? 0) >= WORK_ORDER_DETAIL_LIMIT;

  return (
    <Dialog open={metric !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[88vh] overflow-y-auto bg-white p-0 sm:max-w-3xl">
        {details && metric && (
          <div data-client-brand>
            <DialogHeader className="border-b border-[#efc3c6] bg-gradient-to-br from-[#fff1f2] to-white px-6 py-5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-[#b11016]">Dashboard detail</p>
              <div className="flex items-end justify-between gap-4 pr-6">
                <div>
                  <DialogTitle className="text-xl font-bold tracking-tight text-[#211f20]">{details.title}</DialogTitle>
                  <DialogDescription className="mt-1 text-xs text-slate-500">{details.description}</DialogDescription>
                </div>
                <p className="text-3xl font-bold tracking-tight text-[#b11016]">{number.format(value)}</p>
              </div>
            </DialogHeader>

            <div className="space-y-6 px-6 py-5">
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">By department</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  {details.departments.map((item) => {
                    const share = percent(item.value, item.total);
                    return (
                      <div key={item.department} className="rounded-xl border border-slate-200 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="flex items-center gap-2 font-semibold capitalize text-[#211f20]">
                            <i className="h-2.5 w-2.5 rounded-full" style={{ background: departmentColors[item.department] }} />
                            {item.department}
                          </span>
                          <span className="font-bold text-[#b11016]">{share}%</span>
                        </div>
                        <p className="mt-2 text-lg font-bold text-[#211f20]">
                          {number.format(item.value)}
                          <span className="text-xs font-medium text-slate-400"> / {number.format(item.total)}</span>
                        </p>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#fff1f2]">
                          <div className="h-full rounded-full" style={{ width: `${share}%`, background: departmentColors[item.department] }} />
                        </div>
                        <p className="mt-1.5 text-[10px] text-slate-400">{details.departmentCaption}</p>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section>
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Work orders</h3>
                  <span className="text-[11px] text-slate-400">
                    {number.format(details.workOrders.length)} listed{capped ? ` · first ${WORK_ORDER_DETAIL_LIMIT} active work orders` : ""}
                  </span>
                </div>
                {details.workOrders.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-[#efc3c6] bg-[#fffafa] py-8 text-center text-sm text-slate-500">{details.emptyText}</p>
                ) : (
                  <div className="mt-3 max-h-[42vh] overflow-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[680px] text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold">Work order</th>
                          <th className="px-3 py-2 text-left font-semibold">Department</th>
                          {columns.map((col) => (
                            <th key={col.key} className={`px-3 py-2 text-right font-semibold ${focusColumn[metric] === col.key ? "text-[#b11016]" : ""}`}>
                              {col.label}
                            </th>
                          ))}
                          <th className="w-32 px-3 py-2 text-left font-semibold">Progress</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {details.workOrders.map((row) => {
                          const progress = percent(totalScanned(row), row.generatedCoupons);
                          return (
                            <tr key={`${row.department}-${row.workOrder}`} className="transition-colors hover:bg-[#fff1f2]/50">
                              <td className="px-3 py-2 font-semibold text-[#211f20]">{row.workOrder || "—"}</td>
                              <td className="px-3 py-2 capitalize text-slate-600">{row.department}</td>
                              {columns.map((col) => (
                                <td key={col.key} className={`px-3 py-2 text-right tabular-nums ${focusColumn[metric] === col.key ? "font-bold text-[#b11016]" : "text-slate-600"}`}>
                                  {number.format(col.value(row))}
                                </td>
                              ))}
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#fff1f2]">
                                    <div className="h-full rounded-full bg-[#b11016]" style={{ width: `${progress}%` }} />
                                  </div>
                                  <span className="w-8 text-right text-[10px] text-slate-500">{progress}%</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
