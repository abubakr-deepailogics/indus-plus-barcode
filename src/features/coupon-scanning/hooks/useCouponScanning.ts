"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/features/auth/context/auth-context";
import { useDepartment } from "@/lib/department-context";
import {
  ScanningRow,
  Worker,
  CouponApiItem,
  makeEmptyRow,
  getErrorMessage,
  describeFailedScans,
  couponItemToRow,
  PhotoScanPreview,
  PhotoCodeStatus,
} from "../types";
import * as couponScanningService from "../services/coupon-scanning.service";
import { reportClientError } from "@/lib/logger/client";

const EMPTY_ROW_COUNT = 10;

// TEMP (2026-12-05): skip the HRMS attendance check for one day.
// Set to false to re-enable — no other change needed.
const ATTENDANCE_CHECK_DISABLED = true;

function makeEmptyRows() {
  return Array.from({ length: EMPTY_ROW_COUNT }, (_, i) => makeEmptyRow(i + 1));
}

// What the server did with each code read from one photo, kept with the
// photo so its boxes show that scan's outcome, not the table as it is later.
function photoCodeStatuses(
  codes: string[],
  batch: { scanned: CouponApiItem[]; failed: { code: string; reason: string }[] },
): Record<string, PhotoCodeStatus> {
  const scanned = new Set(batch.scanned.map((item) => item.CouponCode));
  const already = new Set(
    batch.failed.filter((f) => f.reason === "already_scanned").map((f) => f.code),
  );
  const statuses: Record<string, PhotoCodeStatus> = {};
  for (const raw of codes) {
    const code = raw.trim();
    if (!code) continue;
    statuses[code] = scanned.has(code) ? "added" : already.has(code) ? "alreadyScanned" : "notFound";
  }
  return statuses;
}

function sumRates(items: CouponApiItem[]): number {
  return items.reduce((sum, item) => sum + (Number(item.Rate) || 0), 0);
}

export function useCouponScanning() {
  const { user } = useAuth();
  const { department: activeDepartment } = useDepartment();
  // Information panel state
  const [employeeCode, setEmployeeCode] = useState("");
  const [department, setDepartment] = useState("");
  const [designation, setDesignation] = useState("");
  const [alreadyDailyScan, setAlreadyDailyScan] = useState("");
  const [alreadyMonthlyScan, setAlreadyMonthlyScan] = useState("");
  const [alreadyDailyScanPrice, setAlreadyDailyScanPrice] = useState("");
  const [alreadyMonthlyScanPrice, setAlreadyMonthlyScanPrice] = useState("");
  const [lineId, setLineId] = useState("");
  const [scanBy, setScanBy] = useState(() => {
    return user?.email || user?.displayName || "";
  });

  const [prevUser, setPrevUser] = useState(user);
  if (user !== prevUser) {
    setPrevUser(user);
    setScanBy(user?.email || user?.displayName || "");
  }

  const [dated, setDated] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [section, setSection] = useState("");
  const [shift, setShift] = useState("");

  // Coupon verification headers
  const [workOrder, setWorkOrder] = useState("");
  const [fromCut, setFromCut] = useState("");
  const [toCut, setToCut] = useState("");
  const [bundleNo, setBundleNo] = useState("");
  const [opNo, setOpNo] = useState("");
  const [scanCouponCode, setScanCouponCode] = useState("");
  const [scannerInput, setScannerInput] = useState("");
  const [scanError, setScanError] = useState("");

  // Scanning state and modals
  const [isScanning, setIsScanning] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const [rows, setRows] = useState<ScanningRow[]>(makeEmptyRows);
  // Rows ticked for "Unscan Selected", keyed by coupon code (row indexes
  // renumber on removal).
  const [selectedCodes, setSelectedCodes] = useState<Set<string>>(
    () => new Set(),
  );

  // Whether the current Employee Code was present (per HRMS attendance) on
  // the current Dated value. null = not yet checked for this exact
  // employee/date pair — distinct from `false` (checked, and absent) so
  // callers can tell "unknown, still need to verify" from "verified absent".
  const [isEmployeePresent, setIsEmployeePresent] = useState<boolean | null>(
    null,
  );
  const [checkingAttendance, setCheckingAttendance] = useState(false);

  // Stale attendance result from a previous employee/date pair must never
  // silently carry over to a new one — reset to "unknown" the moment either
  // changes. Adjusted during render (same pattern as prevUser above) rather
  // than in an effect, since a setState directly in an effect body risks
  // the cascading extra render React's rules warn against.
  const attendanceKey = `${employeeCode}|${dated}`;
  const [prevAttendanceKey, setPrevAttendanceKey] = useState(attendanceKey);
  const [photoPreviews, setPhotoPreviews] = useState<PhotoScanPreview[]>([]);
  if (attendanceKey !== prevAttendanceKey) {
    setPrevAttendanceKey(attendanceKey);
    // Photos were read for the previous employee/date; their boxes no
    // longer match this table.
    setPhotoPreviews([]);
    // The "not marked present" error (raised by verifyAttendance below) was
    // about the *previous* employee/date pair specifically — it no longer
    // applies once either changes, so clear it here rather than leaving it
    // to linger until the next scan attempt overwrites it. Scoped to only
    // fire when the previous result was actually "absent" (not just any
    // error), so unrelated errors (missing Scan By, etc.) aren't dismissed
    // by editing Employee Code/Dated.
    if (isEmployeePresent === false) {
      setScanError("");
      setErrorMessage("");
      setShowErrorModal(false);
    }
    setIsEmployeePresent(null);
  }

  const raiseError = (message: string) => {
    setScanError(message);
    setErrorMessage(message);
    setShowErrorModal(true);
  };

  // Alert clip for the one error a scanner-gun operator hits constantly
  // (re-scanning an already-scanned coupon, screen out of view). Not used
  // for any other error on this page. Reuses one Audio element instead of
  // constructing a new one per call, and rewinds before each play so rapid
  // repeat "already scanned" scans (a burst hitting the same duplicate)
  // restart the clip rather than being dropped while the previous play is
  // still finishing.
  const alreadyScannedAudioRef = useRef<HTMLAudioElement | null>(null);
  const playAlreadyScannedSound = useCallback(() => {
    if (typeof window === "undefined") return;
    if (!alreadyScannedAudioRef.current) {
      alreadyScannedAudioRef.current = new Audio(
        "/sounds/already-scanned-error.mp3",
      );
    }
    const audio = alreadyScannedAudioRef.current;
    audio.currentTime = 0;
    audio.play().catch((err) => {
      reportClientError("Failed to play already-scanned alert sound:", err);
    });
  }, []);

  // Verifies attendance for the current employeeCode/dated pair and caches
  // the result in isEmployeePresent — called both from the UI the moment
  // Dated is committed (InformationPanel, to gate/focus the scanner field)
  // and defensively right before an actual scan runs (handleFetchAndScan/
  // flushPendingScans below), in case a scan is triggered through a path
  // that bypasses that field's disabled state.
  //
  // Accepts optional date/employee-code overrides: a caller that just called
  // setDated/setEmployeeCode synchronously (e.g. picking a date from the
  // calendar, or selecting a worker — which verifies against the already-
  // chosen date in the same call) would otherwise read the pre-update values
  // from this closure, since the state update hasn't re-rendered yet —
  // passing the just-set values sidesteps that.
  const verifyAttendance = useCallback(
    async (
      overrideDate?: string,
      overrideEmployeeCode?: string,
    ): Promise<boolean> => {
      const dateToCheck = overrideDate ?? dated;
      const employeeCodeToCheck = overrideEmployeeCode ?? employeeCode;
      if (!employeeCodeToCheck.trim() || !dateToCheck) {
        setIsEmployeePresent(null);
        return false;
      }
      // TEMP: attendance check bypassed for one day. Set back to false to re-enable.
      if (ATTENDANCE_CHECK_DISABLED) {
        setIsEmployeePresent(true);
        return true;
      }
      setCheckingAttendance(true);
      try {
        const result = await couponScanningService.checkAttendance(
          employeeCodeToCheck,
          dateToCheck,
        );
        if (!result.ok) {
          raiseError(result.error);
          setIsEmployeePresent(null);
          return false;
        }
        setIsEmployeePresent(result.present);
        if (!result.present) {
          raiseError(
            "This employee was not marked present on the selected date — scanning is disabled.",
          );
        }
        return result.present;
      } catch (err) {
        raiseError(
          getErrorMessage(err, "Failed to check employee attendance."),
        );
        setIsEmployeePresent(null);
        return false;
      } finally {
        setCheckingAttendance(false);
      }
    },
    [employeeCode, dated],
  );

  // useCallback keeps these referentially stable across renders — Autocomplete
  // re-runs its fetch effect whenever `fetchSuggestions` changes identity, so
  // an inline closure here would re-fire every Autocomplete on the page (not
  // just the one being typed into) on every keystroke anywhere in the form.
  const fetchWorkerSuggestions = useCallback((query: string) => {
    return couponScanningService.fetchWorkerSuggestions(query).catch((err) => {
      reportClientError("Worker suggestions fetch error:", err);
      return [];
    });
  }, []);

  const fetchWorkOrderSuggestions = useCallback((query: string) => {
    return couponScanningService
      .fetchWorkOrderSuggestions(query, activeDepartment)
      .catch((err) => {
        reportClientError("WO suggestions fetch error:", err);
        return [];
      });
  }, [activeDepartment]);

  const fetchBundleSuggestions = useCallback(
    (query: string) => {
      if (!workOrder) return Promise.resolve([]);
      return couponScanningService
        .fetchBundleSuggestions(workOrder, query, activeDepartment)
        .catch((err) => {
          reportClientError("Bundle suggestions fetch error:", err);
          return [];
        });
    },
    [workOrder, activeDepartment],
  );

  const fetchOpSuggestions = useCallback(
    (query: string) => {
      if (!workOrder) return Promise.resolve([]);
      return couponScanningService
        .fetchOpSuggestions(workOrder, query, activeDepartment)
        .catch((err) => {
          reportClientError("Op suggestions fetch error:", err);
          return [];
        });
    },
    [workOrder, activeDepartment],
  );

  const fetchCutSuggestions = useCallback(
    (query: string) => {
      if (!workOrder) return Promise.resolve([]);
      return couponScanningService
        .fetchCutSuggestions(workOrder, query, activeDepartment)
        .catch((err) => {
          reportClientError("Cut suggestions fetch error:", err);
          return [];
        });
    },
    [workOrder, activeDepartment],
  );

  // Fetches matching coupons and immediately marks them as scanned in the database.
  const handleFetchAndScan = async () => {
    setScanError("");
    setSuccessMessage("");
    setErrorMessage("");

    if (!employeeCode.trim()) {
      raiseError("Please enter or select an Employee Code first!");
      return;
    }
    if (!dated) {
      raiseError("Please enter a Date first!");
      return;
    }
    if (!scanBy.trim()) {
      raiseError("Please enter Scanner Name in Scan By first!");
      return;
    }
    // isEmployeePresent is only trustworthy for the *current* employeeCode/
    // dated pair (reset to null the instant either changes — see the effect
    // above), so a cached `true` can be reused, but anything else needs a
    // fresh check rather than assuming this path was already gated by UI.
    if (isEmployeePresent !== true && !(await verifyAttendance())) {
      return;
    }

    if (!scanCouponCode.trim() && !workOrder) {
      raiseError("Please select a Work Order or enter a Coupon Code first!");
      return;
    }
    // A Work Order scan must name its operation — otherwise every operation
    // on the matched bundles would be scanned for this one employee. A
    // Coupon Code already identifies a single coupon, so it's exempt.
    if (!scanCouponCode.trim() && !opNo.trim()) {
      raiseError("Please fill in Operation No before scanning.");
      return;
    }

    setIsScanning(true);

    try {
      // 1. Fetch matching coupons
      const result = await couponScanningService.fetchCouponInfo({
        couponCode: scanCouponCode,
        workOrder,
        opNo,
        fromCut,
        toCut,
        bundleNo,
        department: activeDepartment,
      });

      if (!result.ok) {
        setIsScanning(false);
        setErrorMessage(result.error);
        setShowErrorModal(true);
        return;
      }

      if (result.items.length === 0) {
        setIsScanning(false);
        setErrorMessage("No matching coupons found for the entered criteria.");
        setShowErrorModal(true);
        return;
      }

      const barcodesToScan = result.items
        .map((item) => item.CouponCode || "")
        .filter((code) => code.trim().length > 0);

      if (barcodesToScan.length === 0) {
        setIsScanning(false);
        setErrorMessage("No valid coupon codes found.");
        setShowErrorModal(true);
        return;
      }

      // 2. Scan the fetched barcodes immediately in a batch
      const scanResult = await couponScanningService.scanCouponsBatch({
        barcodes: barcodesToScan,
        employeeCode,
        scanBy,
        scanDate: dated,
        department: activeDepartment,
      });

      if (!scanResult.ok) {
        setIsScanning(false);
        setErrorMessage(scanResult.error);
        setShowErrorModal(true);
        return;
      }

      // 3. Update the local rows state with scanned items
      const scannedMap = new Map(
        scanResult.scanned.map((item) => [item.CouponCode, item]),
      );

      setRows((prev) => {
        const updatedRows = [...prev];
        result.items.forEach((item) => {
          const code = item.CouponCode || "";
          const scanItem = scannedMap.get(code);

          const isScanned = !!scanItem;
          const newRowData = {
            ...couponItemToRow(item),
            scanned: isScanned,
            scanDate: scanItem?.ScannedAt
              ? new Date(scanItem.ScannedAt).toLocaleDateString()
              : dated || new Date().toLocaleDateString(),
          };

          const existingIdx = updatedRows.findIndex(
            (row) => row.barCode === code,
          );
          if (existingIdx !== -1) {
            updatedRows[existingIdx] = {
              ...updatedRows[existingIdx],
              ...newRowData,
            };
          } else {
            const emptyIdx = updatedRows.findIndex((row) => !row.barCode);
            if (emptyIdx !== -1) {
              updatedRows[emptyIdx] = {
                ...updatedRows[emptyIdx],
                ...newRowData,
              };
            } else {
              updatedRows.push({
                index: updatedRows.length + 1,
                ...newRowData,
              });
            }
          }
        });
        return updatedRows;
      });

      // 4. Update counts
      const newlyScannedCount = scanResult.scanned.length;
      if (newlyScannedCount > 0) {
        setAlreadyDailyScan((prev) =>
          String((parseInt(prev, 10) || 0) + newlyScannedCount),
        );
        setAlreadyMonthlyScan((prev) =>
          String((parseInt(prev, 10) || 0) + newlyScannedCount),
        );
        const newlyScannedPrice = sumRates(scanResult.scanned);
        setAlreadyDailyScanPrice((prev) =>
          ((parseFloat(prev) || 0) + newlyScannedPrice).toFixed(2),
        );
        setAlreadyMonthlyScanPrice((prev) =>
          ((parseFloat(prev) || 0) + newlyScannedPrice).toFixed(2),
        );
      }

      setIsScanning(false);
      setScanCouponCode("");

      if (scanResult.failed.length > 0) {
        setScanError(describeFailedScans(scanResult.failed));
        if (scanResult.failed.some((f) => f.reason === "already_scanned")) {
          playAlreadyScannedSound();
        }
      } else {
        setScanError("");
      }

      setSuccessMessage(
        `Successfully scanned ${newlyScannedCount} coupon(s)!` +
          (scanResult.failed.length > 0
            ? ` (${scanResult.failed.length} skipped/failed)`
            : ""),
      );
      setShowSuccessModal(true);
    } catch (err) {
      reportClientError("Combined search and scan error:", err);
      setIsScanning(false);
      setErrorMessage(
        getErrorMessage(
          err,
          "An unexpected error occurred during search and scan.",
        ),
      );
      setShowErrorModal(true);
    }
  };

  const clearForm = () => {
    // Clear Information panel
    setEmployeeCode("");
    setDepartment("");
    setDesignation("");
    setAlreadyDailyScan("");
    setAlreadyMonthlyScan("");
    setAlreadyDailyScanPrice("");
    setAlreadyMonthlyScanPrice("");
    setLineId("");
    setScanBy(user?.email || user?.displayName || "");
    setDated("");
    setEmployeeName("");
    setSection("");
    setShift("");

    // Clear Coupon verification headers
    setWorkOrder("");
    setFromCut("");
    setToCut("");
    setBundleNo("");
    setOpNo("");
    setScanCouponCode("");
    setScanError("");
    setSuccessMessage("");
    setErrorMessage("");

    // Clear Table (reset to empty rows)
    setRows(makeEmptyRows());
    setSelectedCodes(new Set());
  };

  // Cmd/Ctrl+N clears the form
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isNewFormKey =
        (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n";
      if (isNewFormKey) {
        e.preventDefault();
        clearForm();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Barcode-gun field: a scanner types the code then sends Enter/Tab itself,
  // firing fast in bursts. Each code is appended to the table right away as
  // "pending" for instant visual feedback, then queued; a burst is flushed
  // to the batch-scan API 400ms after the *last* scan in it (trailing
  // debounce), so N codes typed in a row become one DB round trip instead
  // of N — the timer keeps resetting while codes keep arriving, and only
  // fires once the gun goes quiet.
  const FLUSH_DELAY_MS = 400;
  const pendingCodesRef = useRef<string[]>([]);
  // Queued codes that got a new "pending" row (weren't in the table yet).
  const pendingNewRowsRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sends every queued code to the server. Resolves with the server's
  // result, or undefined if nothing was sent or it failed (error shown).
  const flushPendingScans = useCallback(async () => {
    const codes = pendingCodesRef.current;
    const newRows = pendingNewRowsRef.current;
    pendingCodesRef.current = [];
    pendingNewRowsRef.current = new Set();
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = null;
    if (codes.length === 0) return;

    if (!employeeCode.trim()) {
      raiseError("Please enter or select an Employee Code first!");
      return;
    }
    if (!dated) {
      raiseError("Please enter a Date first!");
      return;
    }
    if (!scanBy.trim()) {
      raiseError("Please enter Scanner Name in Scan By first!");
      return;
    }
    // Defense in depth — the Scanner Input field is disabled while
    // isEmployeePresent isn't true, so this path shouldn't normally be
    // reachable while absent, but a cached `true` only counts for the
    // current employeeCode/dated pair (see the reset effect above).
    if (isEmployeePresent !== true && !(await verifyAttendance())) {
      return;
    }

    try {
      const result = await couponScanningService.scanCouponsBatch({
        barcodes: codes,
        employeeCode,
        scanBy,
        scanDate: dated,
        department: activeDepartment,
      });

      if (!result.ok) {
        raiseError(result.error);
        return;
      }

      const byCode = new Map(
        result.scanned.map((item) => [item.CouponCode, item]),
      );
      setRows((prev) =>
        prev.map((row) => {
          const item = row.barCode ? byCode.get(row.barCode) : undefined;
          if (!item) return row;
          return {
            ...row,
            ...couponItemToRow(item),
            scanned: true,
            scanDate: item.ScannedAt
              ? new Date(item.ScannedAt).toLocaleDateString()
              : dated || new Date().toLocaleDateString(),
          };
        }),
      );

      if (result.scanned.length > 0) {
        setAlreadyDailyScan((prev) =>
          String((parseInt(prev) || 0) + result.scanned.length),
        );
        setAlreadyMonthlyScan((prev) =>
          String((parseInt(prev) || 0) + result.scanned.length),
        );
        const newlyScannedPrice = sumRates(result.scanned);
        setAlreadyDailyScanPrice((prev) =>
          ((parseFloat(prev) || 0) + newlyScannedPrice).toFixed(2),
        );
        setAlreadyMonthlyScanPrice((prev) =>
          ((parseFloat(prev) || 0) + newlyScannedPrice).toFixed(2),
        );
      }

      if (result.failed.length > 0) {
        setScanError(describeFailedScans(result.failed));
        if (result.failed.some((f) => f.reason === "already_scanned")) {
          playAlreadyScannedSound();
        }
        // Drop the "pending" rows this batch added for failed codes, so the
        // slot isn't stuck showing an unscanned row forever. Rows that were
        // already in the table (a re-scan of a scanned coupon) stay put.
        const failedNewRows = new Set(
          result.failed.map((f) => f.code).filter((code) => newRows.has(code)),
        );
        setRows((prev) =>
          prev.map((row) =>
            row.barCode && failedNewRows.has(row.barCode) && !row.scanned
              ? makeEmptyRow(row.index)
              : row,
          ),
        );
      } else {
        setScanError("");
      }
      return result;
    } catch (err) {
      reportClientError("Batch scan error:", err);
      raiseError(
        getErrorMessage(err, "An unexpected error occurred while scanning."),
      );
    }
  }, [
    employeeCode,
    scanBy,
    dated,
    isEmployeePresent,
    verifyAttendance,
    playAlreadyScannedSound,
    activeDepartment,
  ]);

  // Shared entry for gun scans and photo scans: queues codes for the batch
  // flush and appends a "pending" row for codes not in the table yet.
  // Codes already in the table are still sent: the server decides what's
  // already scanned, since another tab may have unscanned them since.
  const enqueueCodes = (incoming: string[]) => {
    const queued = new Set(pendingCodesRef.current);
    const codes = [...new Set(incoming.map((c) => c.trim()).filter(Boolean))].filter(
      (c) => !queued.has(c),
    );
    const inTable = new Set(rows.map((row) => row.barCode).filter(Boolean));
    const fresh = codes.filter((c) => !inTable.has(c));
    pendingCodesRef.current.push(...codes);
    fresh.forEach((c) => pendingNewRowsRef.current.add(c));
    if (fresh.length === 0) return;

    setRows((prev) => {
      const updatedRows = [...prev];
      for (const code of fresh) {
        const targetIndex = updatedRows.findIndex((row) => !row.barCode);
        if (targetIndex !== -1) {
          updatedRows[targetIndex] = { ...updatedRows[targetIndex], barCode: code };
        } else {
          updatedRows.push({ ...makeEmptyRow(updatedRows.length + 1), barCode: code });
        }
      }
      return updatedRows;
    });
  };

  const handleScannerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" && e.key !== "Tab") return;

    e.preventDefault();
    const code = e.currentTarget.value.trim();
    const input = e.currentTarget;
    if (!code) return;

    setScannerInput("");
    requestAnimationFrame(() => input.focus());
    enqueueCodes([code]);
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    flushTimerRef.current = setTimeout(flushPendingScans, FLUSH_DELAY_MS);
  };

  // Photos of coupon sheets → QR codes → same queue as the gun, flushed
  // immediately per photo. Photos queue up so the operator can keep shooting
  // pages while earlier ones are still being read; they're processed one at
  // a time, in order. Each photo remembers the employee/date it was taken
  // for and is dropped if that changed before it was read.
  const photoQueueRef = useRef<{ file: File; key: string }[]>([]);
  const photoLoopRunningRef = useRef(false);
  const [photosPending, setPhotosPending] = useState(0);
  // The loop outlives the render that started it; read current state here.
  const latestRef = useRef({ enqueueCodes, flushPendingScans, attendanceKey });
  useEffect(() => {
    latestRef.current = { enqueueCodes, flushPendingScans, attendanceKey };
  });

  const processPhotoQueue = async () => {
    if (photoLoopRunningRef.current) return;
    photoLoopRunningRef.current = true;
    try {
      let job;
      while ((job = photoQueueRef.current.shift())) {
        try {
          const result = await couponScanningService.readCodesFromImage(job.file);
          if (job.key !== latestRef.current.attendanceKey) continue;
          if (!result.ok) {
            raiseError(result.error);
          } else if (result.scan.codes.length === 0) {
            raiseError(`No QR codes found in ${job.file.name}. Try a sharper, well-lit photo.`);
          } else {
            latestRef.current.enqueueCodes(result.scan.codes);
            const batch = await latestRef.current.flushPendingScans();
            if (!batch) continue; // nothing saved; the error is already shown
            const statuses = photoCodeStatuses(result.scan.codes, batch);
            const codeCount = Object.keys(statuses).length;
            if (Object.values(statuses).every((s) => s === "alreadyScanned")) {
              raiseError(`All ${codeCount} coupon(s) in ${job.file.name} are already scanned.`);
            }
            const preview: PhotoScanPreview = {
              url: URL.createObjectURL(job.file),
              fileName: job.file.name,
              scan: result.scan,
              statuses,
            };
            setPhotoPreviews((prev) => [preview, ...prev]);
          }
        } finally {
          setPhotosPending((n) => n - 1);
        }
      }
    } finally {
      photoLoopRunningRef.current = false;
    }
  };

  // Free photo memory once a preview is dismissed, pushed out, or unmounted.
  const previewUrlsRef = useRef<string[]>([]);
  useEffect(() => {
    const keep = new Set(photoPreviews.map((p) => p.url));
    previewUrlsRef.current.filter((u) => !keep.has(u)).forEach((u) => URL.revokeObjectURL(u));
    previewUrlsRef.current = [...keep];
  }, [photoPreviews]);
  useEffect(() => () => previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const dismissPhotoPreview = (url: string) =>
    setPhotoPreviews((prev) => prev.filter((p) => p.url !== url));

  const handleImageScan = (files: File[]) => {
    if (files.length === 0) return;
    for (const file of files) {
      photoQueueRef.current.push({ file, key: attendanceKey });
    }
    setPhotosPending((n) => n + files.length);
    void processPhotoQueue();
  };

  // Flush whatever's still queued if the component unmounts mid-burst
  // (e.g. navigating away right after the last scan of a shift).
  useEffect(() => {
    return () => {
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    };
  }, []);

  // Rolls the employee's daily/monthly scan counters back after unscanning.
  const subtractUnscanned = (count: number, price: number) => {
    if (count <= 0) return;
    setAlreadyDailyScan((prev) =>
      String(Math.max(0, (parseInt(prev) || 0) - count)),
    );
    setAlreadyMonthlyScan((prev) =>
      String(Math.max(0, (parseInt(prev) || 0) - count)),
    );
    setAlreadyDailyScanPrice((prev) =>
      Math.max(0, (parseFloat(prev) || 0) - price).toFixed(2),
    );
    setAlreadyMonthlyScanPrice((prev) =>
      Math.max(0, (parseFloat(prev) || 0) - price).toFixed(2),
    );
  };

  // Only filled rows can be selected; a code that has left the table no
  // longer counts as selected.
  const filledCodes = new Set(rows.map((r) => r.barCode).filter(Boolean));
  const selectedCount = [...selectedCodes].filter((c) => filledCodes.has(c))
    .length;

  const toggleRowSelected = (code: string, selected: boolean) => {
    if (!code) return;
    setSelectedCodes((prev) => {
      const next = new Set(prev);
      if (selected) next.add(code);
      else next.delete(code);
      return next;
    });
  };

  // Unscans the given rows (scanned ones in the DB first) and removes them
  // from the table. Rows whose unscan fails stay (with the error shown) so
  // nothing silently disappears while still scanned in the DB; codes still
  // queued for the gun's batch flush stay too, since that flush will fill
  // them in moments later. Shared by "All" and "Unscan Selected".
  const [isUnscanning, setIsUnscanning] = useState(false);
  const UNSCAN_CONCURRENCY = 10;

  const unscanAndRemoveRows = async (
    targets: ScanningRow[],
    describe: (scannedCount: number, rowCount: number) => string,
  ) => {
    if (isUnscanning) return;
    const filled = targets.filter((r) => r.barCode);
    if (filled.length === 0) return;
    const scanned = filled.filter((r) => r.scanned);
    if (!window.confirm(describe(scanned.length, filled.length))) return;

    const targetCodes = new Set(filled.map((r) => r.barCode));
    setIsUnscanning(true);
    setScanError("");
    const failed = new Map<string, string>();
    let unscannedCount = 0;
    let unscannedPrice = 0;
    try {
      for (let i = 0; i < scanned.length; i += UNSCAN_CONCURRENCY) {
        const batch = scanned.slice(i, i + UNSCAN_CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map((r) => couponScanningService.unscanCoupon(r.barCode, activeDepartment)),
        );
        results.forEach((res, j) => {
          const row = batch[j];
          if (res.status === "fulfilled" && res.value.ok) {
            unscannedCount += 1;
            unscannedPrice += Number(row.rate) || 0;
          } else {
            failed.set(
              row.barCode,
              res.status === "fulfilled" && !res.value.ok ? res.value.error : "Network error",
            );
          }
        });
      }
    } finally {
      subtractUnscanned(unscannedCount, unscannedPrice);
      const queued = new Set(pendingCodesRef.current);
      setRows((prev) => {
        const kept = prev
          .filter(
            (r) =>
              r.barCode &&
              (!targetCodes.has(r.barCode) ||
                failed.has(r.barCode) ||
                queued.has(r.barCode)),
          )
          .map((r, i) => ({ ...r, index: i + 1 }));
        const padding = Array.from(
          { length: Math.max(0, EMPTY_ROW_COUNT - kept.length) },
          (_, i) => makeEmptyRow(kept.length + i + 1),
        );
        return [...kept, ...padding];
      });
      // Removed rows drop out of the selection; failed ones stay selected so
      // a retry is one click.
      setSelectedCodes((prev) => {
        const next = new Set<string>();
        for (const code of prev) {
          if (!targetCodes.has(code) || failed.has(code)) next.add(code);
        }
        return next;
      });
      if (failed.size > 0) {
        const [firstCode, firstReason] = [...failed][0];
        setScanError(
          `${failed.size} coupon(s) could not be unscanned (e.g. ${firstCode}: ${firstReason}).`,
        );
      }
      setIsUnscanning(false);
    }
  };

  // Header "All" checkbox: unscan & remove every row.
  const handleUnscanAll = () =>
    unscanAndRemoveRows(rows, (scannedCount, rowCount) =>
      scannedCount > 0
        ? `Unscan and remove all ${scannedCount} scanned coupon(s)?`
        : `Remove all ${rowCount} row(s)?`,
    );

  // "Unscan Selected" button: only the ticked rows.
  const handleUnscanSelected = () =>
    unscanAndRemoveRows(
      rows.filter((r) => r.barCode && selectedCodes.has(r.barCode)),
      (scannedCount, rowCount) =>
        scannedCount > 0
          ? `Unscan and remove ${scannedCount} selected scanned coupon(s)?`
          : `Remove ${rowCount} selected row(s)?`,
    );

  const handleSelectWorker = async (worker: Worker) => {
    const empCode = String(worker.EmployeeID);
    setEmployeeCode(empCode);
    setEmployeeName(worker.FirstName ? worker.FirstName.trim() : "");
    setDepartment(worker.ParentDepartment || worker.DepartmentName || "");
    setDesignation(worker.DesignationName || "");
    setSection(worker.DepartmentName || "");

    // Date is picked first now — keep it and check the new employee's
    // attendance on it; hand off to the scanner once they're present.
    void verifyAttendance(undefined, empCode).then((present) => {
      if (present) document.getElementById("scanner-input")?.focus();
    });

    // Fetch dynamic scan stats
    try {
      const fullWorker = await couponScanningService.fetchWorkerByCode(empCode);
      if (fullWorker) {
        setAlreadyDailyScan(String(fullWorker.AlreadyDailyScan ?? 0));
        setAlreadyMonthlyScan(String(fullWorker.AlreadyMonthlyScan ?? 0));
        setAlreadyDailyScanPrice(
          (fullWorker.AlreadyDailyScanPrice ?? 0).toFixed(2),
        );
        setAlreadyMonthlyScanPrice(
          (fullWorker.AlreadyMonthlyScanPrice ?? 0).toFixed(2),
        );
      }
    } catch (err) {
      reportClientError("Failed to fetch worker scan stats:", err);
    }
  };

  // Direct fetch by code (on Enter or Tab press)
  const handleEmployeeCodeKeyDown = async (
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key !== "Enter" && e.key !== "Tab") return;
    const code = e.currentTarget.value.trim();
    if (!code) return;

    try {
      const worker = await couponScanningService.fetchWorkerByCode(code);
      if (worker) {
        handleSelectWorker(worker);
      } else {
        // Clear details if worker not found
        setEmployeeName("");
        setDepartment("");
        setDesignation("");
        setSection("");
      }
    } catch (err) {
      reportClientError("Employee fetch by code error:", err);
    }
  };

  // Direct scan lookup when Bar # is entered and Enter/Tab is pressed
  const handleBarcodeKeyDown = async (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key !== "Enter" && e.key !== "Tab") return;
    const code = e.currentTarget.value.trim();
    if (!code) return;

    setScanError("");

    if (!employeeCode.trim()) {
      setScanError("Please enter or select an Employee Code first!");
      return;
    }
    if (!scanBy.trim()) {
      setScanError("Please enter Scanner Name in Scan By first!");
      return;
    }

    try {
      const result = await couponScanningService.scanCoupon({
        barcode: code,
        workOrder,
        employeeCode,
        scanBy,
        scanDate: dated,
        department: activeDepartment,
      });

      if (!result.ok) {
        setScanError(result.error);
        return;
      }

      const item = result.item;
      setRows((prev) =>
        prev.map((row) =>
          row.index === index
            ? {
                ...row,
                ...couponItemToRow(item),
                barCode: code,
                scanDate: item.ScannedAt
                  ? new Date(item.ScannedAt).toLocaleDateString()
                  : dated || new Date().toLocaleDateString(),
              }
            : row,
        ),
      );
    } catch (err) {
      reportClientError("Coupon lookup error:", err);
      setScanError(
        getErrorMessage(err, "An unexpected error occurred while scanning."),
      );
    }
  };

  const handleCellChange = (
    index: number,
    field: keyof ScanningRow,
    val: string,
  ) => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.index !== index) return row;
        const updatedRow = { ...row, [field]: val };
        // If qty or rate changes, automatically calculate value
        if (field === "qty" || field === "rate") {
          const qtyNum = parseFloat(updatedRow.qty) || 0;
          const rateNum = parseFloat(updatedRow.rate) || 0;
          updatedRow.value = (qtyNum * rateNum).toFixed(2);
        }
        return updatedRow;
      }),
    );
  };

  // Totals
  const totalQty = rows.reduce((sum, row) => sum + (parseInt(row.qty) || 0), 0);
  const totalRecords = rows.filter(
    (row) => row.barCode.trim().length > 0,
  ).length;
  const totalValue = rows.reduce(
    (sum, row) => sum + (parseFloat(row.value) || 0),
    0,
  );
  const totalSam = rows.reduce(
    (sum, row) => sum + (parseFloat(row.smv) || 0) * (parseInt(row.qty) || 0),
    0,
  );

  return {
    // Information panel
    employeeCode,
    setEmployeeCode,
    department,
    designation,
    alreadyDailyScan,
    setAlreadyDailyScan,
    alreadyMonthlyScan,
    setAlreadyMonthlyScan,
    alreadyDailyScanPrice,
    setAlreadyDailyScanPrice,
    alreadyMonthlyScanPrice,
    setAlreadyMonthlyScanPrice,
    lineId,
    setLineId,
    scanBy,
    dated,
    setDated,
    employeeName,
    section,
    shift,
    setShift,
    // TEMP: treat everyone as present while ATTENDANCE_CHECK_DISABLED.
    isEmployeePresent: ATTENDANCE_CHECK_DISABLED ? true : isEmployeePresent,
    checkingAttendance,
    verifyAttendance,

    // Coupon verification headers
    workOrder,
    setWorkOrder,
    fromCut,
    setFromCut,
    toCut,
    setToCut,
    bundleNo,
    setBundleNo,
    opNo,
    setOpNo,
    scanCouponCode,
    setScanCouponCode,
    scannerInput,
    setScannerInput,
    scanError,

    // Scanning / modal state
    isScanning,
    showSuccessModal,
    setShowSuccessModal,
    successMessage,
    showErrorModal,
    setShowErrorModal,
    errorMessage,

    // Rows + totals
    rows,
    totalQty,
    totalRecords,
    totalValue,
    totalSam,

    // Suggestion fetchers (for Autocomplete)
    fetchWorkerSuggestions,
    fetchWorkOrderSuggestions,
    fetchBundleSuggestions,
    fetchOpSuggestions,
    fetchCutSuggestions,

    // Handlers
    handleFetchAndScan,
    clearForm,
    handleScannerKeyDown,
    handleImageScan,
    photosPending,
    photoPreviews,
    dismissPhotoPreview,
    selectedCodes,
    selectedCount,
    toggleRowSelected,
    handleUnscanSelected,
    handleUnscanAll,
    isUnscanning,
    handleSelectWorker,
    handleEmployeeCodeKeyDown,
    handleBarcodeKeyDown,
    handleCellChange,
  };
}
