// Single source of truth for how a Bundle ID is *shown* to users:
// "<work order digits>-<4-digit sequence>", e.g. W/O-007018 + 1 -> "007018-0001".
// Display-only — stored/scanned/coupon values are never changed by this.
//
// Raw bundle numbers exist in several shapes across the system:
//   "0001"          Cut Planning (sequence only)
//   "0070180001"    Washing / ERP (work-order digits + sequence)
//   "70180001"      ERP with leading zeros of the work order dropped
//   "RW002653001"   Rework bundles (left untouched)
//   "007018-0001"   already formatted (returned as is)

const SEQUENCE_LENGTH = 4;

export function formatBundleDisplayId(
  workOrder: string | number | null | undefined,
  bundleNo: string | number | null | undefined,
): string {
  const bundle = String(bundleNo ?? "").trim();
  if (!bundle) return "";
  if (bundle.includes("-") || /^RW/i.test(bundle) || !/^\d+$/.test(bundle)) return bundle;

  const woDigits = String(workOrder ?? "").replace(/\D/g, "");
  if (!woDigits) return bundle; // can't build a prefix — show the raw value

  const trimmedWo = woDigits.replace(/^0+/, "");
  let sequence = bundle;
  if (bundle.length > SEQUENCE_LENGTH) {
    if (bundle.startsWith(woDigits)) sequence = bundle.slice(woDigits.length);
    else if (trimmedWo && bundle.startsWith(trimmedWo)) sequence = bundle.slice(trimmedWo.length);
    else sequence = bundle.slice(-SEQUENCE_LENGTH);
  }
  if (!sequence) return bundle;

  return `${woDigits.padStart(6, "0")}-${sequence.padStart(SEQUENCE_LENGTH, "0")}`;
}
