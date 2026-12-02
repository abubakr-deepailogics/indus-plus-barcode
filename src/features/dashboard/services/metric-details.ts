import type { DashboardInsights, DashboardMetric, DashboardDepartment, WorkOrderInsight } from "../types";

export interface DepartmentShare { department: DashboardDepartment; value: number; total: number; }

export interface MetricDetails {
  title: string;
  description: string;
  /** Per-department value against its total (drives the bars). */
  departments: DepartmentShare[];
  departmentCaption: string;
  /** Work orders relevant to this metric, already sorted. */
  workOrders: WorkOrderInsight[];
  emptyText: string;
}

const byDesc = (key: keyof Pick<WorkOrderInsight, "generatedCoupons" | "scannedCoupons" | "pendingCoupons">) =>
  (a: WorkOrderInsight, b: WorkOrderInsight) => b[key] - a[key] || a.workOrder.localeCompare(b.workOrder);

// What each dashboard card opens: the same figures the card shows, broken
// down by department and by work order. Uses only data already returned by
// /api/dashboard/insights, so no extra request per click.
export function buildMetricDetails(metric: DashboardMetric, data: DashboardInsights): MetricDetails {
  const rows = data.workOrderDetails ?? [];
  switch (metric) {
    case "total":
      return {
        title: "Total coupons",
        description: "All coupons on work orders that had a scan in the selected tenure.",
        departments: data.departments.map((d) => ({ department: d.department, value: d.generatedCoupons, total: data.generatedCoupons })),
        departmentCaption: "share of all coupons",
        workOrders: [...rows].sort(byDesc("generatedCoupons")),
        emptyText: "No work orders were active in this tenure.",
      };
    case "scanned":
      return {
        title: "Scanned coupons",
        description: "Coupons scanned in the selected tenure, against each work order's total.",
        departments: data.departments.map((d) => ({ department: d.department, value: d.scannedCoupons, total: d.generatedCoupons })),
        departmentCaption: "scanned of department total",
        workOrders: rows.filter((r) => r.scannedCoupons > 0).sort(byDesc("scannedCoupons")),
        emptyText: "No coupons were scanned in this tenure.",
      };
    case "completed":
      return {
        title: "Completed work orders",
        description: "Active work orders with every coupon now scanned.",
        departments: data.departments.map((d) => ({
          department: d.department,
          value: rows.filter((r) => r.department === d.department && r.pendingCoupons === 0).length,
          total: d.activeWorkOrders,
        })),
        departmentCaption: "completed of active work orders",
        workOrders: rows.filter((r) => r.pendingCoupons === 0).sort(byDesc("generatedCoupons")),
        emptyText: "No work order is fully scanned yet.",
      };
    case "pending":
      return {
        title: "Pending coupons",
        description: "Coupons still awaiting a scan on the active work orders.",
        departments: data.departments.map((d) => ({ department: d.department, value: d.pendingCoupons, total: d.generatedCoupons })),
        departmentCaption: "pending of department total",
        workOrders: rows.filter((r) => r.pendingCoupons > 0).sort(byDesc("pendingCoupons")),
        emptyText: "Nothing is pending — every coupon is scanned.",
      };
  }
}
