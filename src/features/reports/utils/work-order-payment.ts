// Order-Wise-style payment columns for one Work Order row of the Reports
// dashboard's Work Order tab. Same formulas as buildOrderWiseReport in
// finance-report.service.ts, using the Style Bulletin header totals: Previous
// Paid comes from the wage ledger, Current is the unpaid scans within the
// selected date range. Kept as a plain function so the arithmetic is
// unit-testable in isolation.

export interface WorkOrderPaymentInput {
  pieceRate: number | null; // per-garment Total Rate (Style Bulletin, all ops)
  samPerPiece: number | null; // per-garment Total SAM (Style Bulletin, all ops)
  plan: number | null; // (pieceRate + incentive) * orderQty
  previousPaid: number; // sum(qty * rate) already paid in wages
  currentClaim: number; // sum(qty * rate) of unpaid scans within the range
  opInc: number; // sum(qty * incentive) over the same paid + unpaid coupons
}

export interface WorkOrderPayment {
  totalClaim: number;
  total: number;
  balance: number | null;
  qtyProduced: number | null;
  minutesProduced: number | null;
}

export function deriveWorkOrderPayment(
  input: WorkOrderPaymentInput,
): WorkOrderPayment {
  const totalClaim = input.previousPaid + input.currentClaim;
  const total = totalClaim + input.opInc;
  // Plan already includes incentive ((rate + incentive) × qty), so the
  // remaining balance subtracts everything earned including Op Inc.
  const balance = input.plan != null ? input.plan - total : null;

  // Qty Produced = this range's claim ÷ one garment's piece rate; Minutes
  // Produced is that SAME (unrounded) ratio × one garment's SAM. A missing
  // or zero piece rate can't be divided by — show "—" rather than a fake 0.
  const hasRate = input.pieceRate != null && input.pieceRate > 0;
  const qtyExact = hasRate ? input.currentClaim / input.pieceRate! : null;
  const qtyProduced = qtyExact != null ? Math.round(qtyExact) : null;
  const minutesProduced =
    qtyExact != null && input.samPerPiece != null
      ? Math.round(input.samPerPiece * qtyExact)
      : null;

  return { totalClaim, total, balance, qtyProduced, minutesProduced };
}
