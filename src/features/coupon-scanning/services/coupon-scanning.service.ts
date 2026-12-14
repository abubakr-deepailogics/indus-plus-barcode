import type {
  CouponApiItem,
  Worker,
  OperationSuggestion,
  PhotoScan,
} from "../types";
import type { CouponDepartment } from "@/lib/department-classification";

async function getJson<T>(url: string): Promise<T | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  return response.json();
}

export function fetchWorkerSuggestions(query: string): Promise<Worker[]> {
  return getJson<Worker[]>(
    `/api/workers?query=${encodeURIComponent(query)}`,
  ).then((data) => data ?? []);
}

export function fetchWorkerByCode(code: string): Promise<Worker | null> {
  return getJson<Worker>(`/api/workers?code=${encodeURIComponent(code)}`);
}

// Was this employee present (per HRMS attendance) on this date? `date` is
// the yyyy-MM-dd form already used for `dated` elsewhere in this feature.
export async function checkAttendance(
  employeeCode: string,
  date: string,
): Promise<{ ok: true; present: boolean } | { ok: false; error: string }> {
  const response = await fetch(
    `/api/workers/attendance?code=${encodeURIComponent(employeeCode)}&date=${encodeURIComponent(date)}`,
  );
  const data = await response.json();
  if (!response.ok) {
    return { ok: false, error: data.error || "Failed to check attendance." };
  }
  return { ok: true, present: !!data.present };
}

export function fetchWorkOrderSuggestions(
  query: string,
  department: CouponDepartment,
): Promise<string[]> {
  return getJson<string[]>(
    `/api/open-order/suggestions?query=${encodeURIComponent(query)}&only_generated=true&department=${encodeURIComponent(department)}`,
  ).then((data) => data ?? []);
}

function fetchCouponSuggestions(
  workOrder: string,
  type: "bundle" | "operation" | "cut",
  query: string,
  onlyGenerated: boolean,
  department: CouponDepartment,
) {
  const suffix = onlyGenerated ? "&only_generated=true" : "";
  return getJson<unknown[]>(
    `/api/coupons/suggestions?wo=${encodeURIComponent(workOrder)}&type=${type}&query=${encodeURIComponent(query)}${suffix}&department=${encodeURIComponent(department)}`,
  ).then((data) => data ?? []);
}

export function fetchBundleSuggestions(
  workOrder: string,
  query: string,
  department: CouponDepartment,
): Promise<string[]> {
  return fetchCouponSuggestions(
    workOrder,
    "bundle",
    query,
    true,
    department,
  ) as Promise<string[]>;
}

export function fetchOpSuggestions(
  workOrder: string,
  query: string,
  department: CouponDepartment,
): Promise<OperationSuggestion[]> {
  return fetchCouponSuggestions(
    workOrder,
    "operation",
    query,
    true,
    department,
  ) as Promise<OperationSuggestion[]>;
}

export function fetchCutSuggestions(
  workOrder: string,
  query: string,
  department: CouponDepartment,
) {
  return fetchCouponSuggestions(
    workOrder,
    "cut",
    query,
    false,
    department,
  ) as Promise<string[]>;
}

// Step 1: "Fetch Info" — looks up matching coupons without marking them
// scanned. Either a raw coupon code or a work order + filters combo.
export async function fetchCouponInfo(params: {
  couponCode?: string;
  workOrder?: string;
  opNo?: string;
  fromCut?: string;
  toCut?: string;
  bundleNo?: string;
  department: CouponDepartment;
}): Promise<
  { ok: true; items: CouponApiItem[] } | { ok: false; error: string }
> {
  const { couponCode, workOrder, opNo, fromCut, toCut, bundleNo, department } =
    params;
  const url = couponCode?.trim()
    ? `/api/coupons/scan?mode=fetch&barcode=${encodeURIComponent(couponCode.trim())}&department=${encodeURIComponent(department)}`
    : `/api/coupons/scan?mode=fetch&wo=${encodeURIComponent(workOrder ?? "")}&op=${encodeURIComponent(opNo ?? "")}&fromCut=${encodeURIComponent(fromCut ?? "")}&toCut=${encodeURIComponent(toCut ?? "")}&bundle=${encodeURIComponent(bundleNo ?? "")}&department=${encodeURIComponent(department)}`;

  const response = await fetch(url);
  const data = await response.json();

  if (!response.ok) {
    return { ok: false, error: data.error || "Failed to fetch coupon info." };
  }
  return { ok: true, items: Array.isArray(data) ? data : [data] };
}

// Step 2: marks a single coupon as scanned in the database.
export async function scanCoupon(params: {
  barcode: string;
  workOrder?: string;
  employeeCode: string;
  scanBy: string;
  scanDate: string;
  department: CouponDepartment;
}): Promise<{ ok: true; item: CouponApiItem } | { ok: false; error: string }> {
  const { barcode, workOrder, employeeCode, scanBy, scanDate, department } =
    params;
  const woParam = workOrder ? `&wo=${encodeURIComponent(workOrder)}` : "";
  const response = await fetch(
    `/api/coupons/scan?barcode=${encodeURIComponent(barcode)}${woParam}&employeeCode=${encodeURIComponent(employeeCode)}&scanBy=${encodeURIComponent(scanBy)}&scanDate=${encodeURIComponent(scanDate)}&department=${encodeURIComponent(department)}`,
  );
  const data = await response.json();

  if (!response.ok) {
    return { ok: false, error: data.error || "Failed to scan coupon." };
  }
  const items = Array.isArray(data) ? data : [data];
  return { ok: true, item: items[0] || {} };
}

// A code that didn't get scanned, with the exact reason why — kept
// distinct rather than lumped into one vague "already scanned or not
// found" message, so the UI can tell the user precisely which it was.
export interface FailedScan {
  code: string;
  reason: "already_scanned" | "not_found";
}

// Batch version of scanCoupon — one request for a whole burst of scanner-gun
// codes instead of one request per code. Returns full row detail for every
// code that was actually flipped to scanned, plus the codes that weren't
// (each with its own reason) so the caller can flag them without a second
// round trip.
export async function scanCouponsBatch(params: {
  barcodes: string[];
  employeeCode: string;
  scanBy: string;
  scanDate: string;
  department: CouponDepartment;
}): Promise<
  | { ok: true; scanned: CouponApiItem[]; failed: FailedScan[] }
  | { ok: false; error: string }
> {
  const response = await fetch("/api/coupons/scan/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) {
    return { ok: false, error: data.error || "Failed to scan coupons." };
  }
  return { ok: true, scanned: data.scanned ?? [], failed: data.failed ?? [] };
}

// Sends a photo of a coupon sheet to /api/coupons/scan/image, which returns
// every QR code text it can decode in the image (reading order) and where
// the read/unreadable codes sit in the photo.
export async function readCodesFromImage(
  file: File,
): Promise<{ ok: true; scan: PhotoScan } | { ok: false; error: string }> {
  const body = new FormData();
  body.append("file", file);
  try {
    const response = await fetch("/api/coupons/scan/image", {
      method: "POST",
      body,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        error: data.error || "Failed to read QR codes from image.",
      };
    }
    return {
      ok: true,
      scan: {
        codes: Array.isArray(data.codes) ? data.codes : [],
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
        found: Array.isArray(data.found) ? data.found : [],
        missed: Array.isArray(data.missed) ? data.missed : [],
      },
    };
  } catch {
    return {
      ok: false,
      error: "Could not reach the server to read the image.",
    };
  }
}

export async function unscanCoupon(
  couponCode: string,
  department: CouponDepartment,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const response = await fetch("/api/coupons/unscan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ couponCode, department }),
  });
  const data = await response.json();
  if (!response.ok) {
    return { ok: false, error: data.error || "Failed to unscan coupon." };
  }
  return { ok: true };
}
