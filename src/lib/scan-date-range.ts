// Tenure filter shared by Coupon Tracing's list, PDF and Unscan / Delete
// routes. Dates travel as yyyy-MM-dd calendar days with the reports'
// inclusive-day rule (col >= from AND col < to + 1 day). A scanned coupon is
// matched on when it was scanned (ScannedAt); an unscanned one has no
// ScannedAt, so it's matched on when it was generated (InsertedAt) instead —
// otherwise "Not scanned" under any tenure would always come back empty.

export interface ScanDateRange {
  scannedFrom?: string;
  scannedTo?: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// A lone bound is a single day (picking one date in the calendar), matching
// how the reports' range label treats it.
export function readScanDateRange(
  fromInput: unknown,
  toInput: unknown,
): ScanDateRange | { error: string } {
  const from = String(fromInput ?? "").trim();
  const to = String(toInput ?? "").trim();
  if (!from && !to) return {};
  if ((from && !isValidIsoDate(from)) || (to && !isValidIsoDate(to))) {
    return { error: "Scan dates must be valid yyyy-MM-dd dates." };
  }
  const scannedFrom = from || to;
  const scannedTo = to || from;
  if (scannedFrom > scannedTo) {
    return { error: "Scan date 'from' must be on or before 'to'." };
  }
  return { scannedFrom, scannedTo };
}

// SQL condition for a tenure over dbo.QrCode_Coupon (see the header note);
// `alias` is the table alias ("" when unaliased). The caller binds
// @scannedFrom and @scannedTo as sql.Date when this returns any conditions.
export function couponTenureConditions(alias: string, range: ScanDateRange): string[] {
  if (!range.scannedFrom || !range.scannedTo) return [];
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  const within = (name: string) =>
    `${col(name)} >= @scannedFrom AND ${col(name)} < DATEADD(day, 1, @scannedTo)`;
  return [
    `((${col("IsScanned")} = 1 AND ${within("ScannedAt")}) OR (${col("IsScanned")} = 0 AND ${within("InsertedAt")}))`,
  ];
}
