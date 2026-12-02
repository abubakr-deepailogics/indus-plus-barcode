export type DashboardDepartment = "sewing" | "washing" | "finishing";

export interface DepartmentInsight { department: DashboardDepartment; generatedCoupons: number; scannedCoupons: number; pendingCoupons: number; activeWorkOrders: number; completionRate: number; }
export interface DailyOutputInsight { date: string; sewing: number; washing: number; finishing: number; }
export interface WorkOrderInsight { department: DashboardDepartment; workOrder: string; generatedCoupons: number; scannedCoupons: number; pendingCoupons: number; completionRate: number; }
export interface DashboardActivity { id: string; type: "scan" | "generation"; department: DashboardDepartment; workOrder: string; couponCount?: number; occurredAt: string; }

// Coupons GENERATED (InsertedAt) inside the selected tenure, and how far
// each of them has got since — the generation side of the flow, alongside
// the scan-driven figures above.
export interface DepartmentGenerationInsight { department: DashboardDepartment; generatedCoupons: number; scannedCoupons: number; pendingCoupons: number; workOrders: number; }
export interface GenerationInsight {
  generatedCoupons: number; scannedCoupons: number; pendingCoupons: number; workOrders: number;
  departments: DepartmentGenerationInsight[]; daily: DailyOutputInsight[]; recent: DashboardActivity[];
}

// The dashboard's metric cards, each of which opens a detail view.
export type DashboardMetric = "total" | "scanned" | "completed" | "pending";

export interface DashboardInsights {
  generatedCoupons: number; scannedCoupons: number; pendingCoupons: number; activeWorkOrders: number; completedWorkOrders: number; todayScans: number; yesterdayScans: number; monthScans: number; completionRate: number;
  departments: DepartmentInsight[]; dailyOutput: DailyOutputInsight[]; workOrders: WorkOrderInsight[]; recentActivities: DashboardActivity[];
  /** Every active work order in the tenure (capped at WORK_ORDER_DETAIL_LIMIT), for the card details. */
  workOrderDetails: WorkOrderInsight[];
  generation: GenerationInsight;
}
