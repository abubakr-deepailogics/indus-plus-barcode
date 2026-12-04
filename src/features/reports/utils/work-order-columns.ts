import type { WorkOrderReportItem } from "../types";

// The Work Order tab's flat (Work Order mode) table: ONE column list shared
// by the on-screen table, the print table and the CSV export, so the three
// can never drift out of order. The Work Order # column itself is rendered
// by each table (badge on screen, plain in print) and is not listed here.

export interface WorkOrderTotals {
  samPerPiece: number;
  pieceRate: number;
  qty: number;
  plan: number;
  previousPaid: number;
  currentClaim: number;
  totalClaim: number;
  balance: number;
  opInc: number;
  total: number;
  minutesProduced: number;
  qtyProduced: number;
}

export interface WorkOrderColumn {
  header: string; // screen + CSV header
  printHeader: string;
  emphasis?: "bold" | "money"; // screen styling hint only
  cell: (wo: WorkOrderReportItem) => string;
  csv: (wo: WorkOrderReportItem) => string | number;
  footer: (totals: WorkOrderTotals) => string;
}

function formatAmount(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const amountOrDash = (v: number | null) => (v != null ? formatAmount(v) : "—");
const intOrDash = (v: number | null) => (v != null ? v.toLocaleString() : "—");
const csvMoney = (v: number | null) => (v != null ? Number(v.toFixed(2)) : "");

export const WORK_ORDER_COLUMNS: WorkOrderColumn[] = [
  {
    header: "Total SAM",
    printHeader: "TOTAL SAM",
    cell: (wo) => (wo.samPerPiece != null ? wo.samPerPiece.toFixed(3) : "—"),
    csv: (wo) =>
      wo.samPerPiece != null ? Number(wo.samPerPiece.toFixed(3)) : "",
    footer: (t) => t.samPerPiece.toFixed(3), // summed like Total Rate
  },
  {
    header: "Total Rate",
    printHeader: "TOTAL RATE",
    cell: (wo) => amountOrDash(wo.pieceRate),
    csv: (wo) => csvMoney(wo.pieceRate),
    footer: (t) => formatAmount(t.pieceRate),
  },
  {
    header: "Qty",
    printHeader: "QTY",
    emphasis: "bold",
    cell: (wo) => intOrDash(wo.orderQty),
    csv: (wo) => wo.orderQty ?? "",
    footer: (t) => t.qty.toLocaleString(),
  },
  {
    header: "Plan",
    printHeader: "PLAN",
    cell: (wo) => amountOrDash(wo.plan),
    csv: (wo) => csvMoney(wo.plan),
    footer: (t) => formatAmount(t.plan),
  },
  {
    header: "Previous Paid",
    printHeader: "PREV. PAID",
    cell: (wo) => formatAmount(wo.previousPaid),
    csv: (wo) => csvMoney(wo.previousPaid),
    footer: (t) => formatAmount(t.previousPaid),
  },
  {
    header: "Current",
    printHeader: "CURRENT",
    emphasis: "money",
    cell: (wo) => formatAmount(wo.currentClaim),
    csv: (wo) => csvMoney(wo.currentClaim),
    footer: (t) => formatAmount(t.currentClaim),
  },
  {
    header: "Total Claim",
    printHeader: "TOTAL CLAIM",
    emphasis: "bold",
    cell: (wo) => formatAmount(wo.totalClaim),
    csv: (wo) => csvMoney(wo.totalClaim),
    footer: (t) => formatAmount(t.totalClaim),
  },
  {
    header: "Balance",
    printHeader: "BALANCE",
    cell: (wo) => amountOrDash(wo.balance),
    csv: (wo) => csvMoney(wo.balance),
    footer: (t) => formatAmount(t.balance),
  },
  {
    header: "Op Inc",
    printHeader: "OP INC",
    cell: (wo) => formatAmount(wo.opInc),
    csv: (wo) => csvMoney(wo.opInc),
    footer: (t) => formatAmount(t.opInc),
  },
  {
    header: "Total",
    printHeader: "TOTAL",
    emphasis: "money",
    cell: (wo) => formatAmount(wo.total),
    csv: (wo) => csvMoney(wo.total),
    footer: (t) => formatAmount(t.total),
  },
  {
    header: "Minutes Produced",
    printHeader: "MIN. PROD.",
    cell: (wo) => intOrDash(wo.minutesProduced),
    csv: (wo) => wo.minutesProduced ?? "",
    footer: (t) => t.minutesProduced.toLocaleString(),
  },
  {
    header: "Qty Produced",
    printHeader: "QTY PROD.",
    cell: (wo) => intOrDash(wo.qtyProduced),
    csv: (wo) => wo.qtyProduced ?? "",
    footer: (t) => t.qtyProduced.toLocaleString(),
  },
];

export function computeWorkOrderTotals(
  rows: WorkOrderReportItem[],
): WorkOrderTotals {
  const t: WorkOrderTotals = {
    samPerPiece: 0,
    pieceRate: 0,
    qty: 0,
    plan: 0,
    previousPaid: 0,
    currentClaim: 0,
    totalClaim: 0,
    balance: 0,
    opInc: 0,
    total: 0,
    minutesProduced: 0,
    qtyProduced: 0,
  };
  for (const wo of rows) {
    t.samPerPiece += wo.samPerPiece ?? 0;
    t.pieceRate += wo.pieceRate ?? 0;
    t.qty += wo.orderQty ?? 0;
    t.plan += wo.plan ?? 0;
    t.previousPaid += wo.previousPaid;
    t.currentClaim += wo.currentClaim;
    t.totalClaim += wo.totalClaim;
    t.balance += wo.balance ?? 0;
    t.opInc += wo.opInc;
    t.total += wo.total;
    t.minutesProduced += wo.minutesProduced ?? 0;
    t.qtyProduced += wo.qtyProduced ?? 0;
  }
  return t;
}
