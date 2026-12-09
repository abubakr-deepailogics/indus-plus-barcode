/**
 * Page buttons to show: always the first and last page, the current page with
 * `around` neighbours on each side, and "…" for the gaps. A gap of exactly one
 * page shows that page instead of "…".
 *   pageNumbers(6, 46) -> [1, "…", 5, 6, 7, "…", 46]
 */
export function pageNumbers(current: number, total: number, around = 1): (number | "…")[] {
  if (total <= 1) return [1];
  const page = Math.min(Math.max(1, current), total);
  const shown = new Set([1, total]);
  for (let p = page - around; p <= page + around; p++) if (p >= 1 && p <= total) shown.add(p);
  const sorted = [...shown].sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  for (const p of sorted) {
    const prev = out[out.length - 1];
    if (typeof prev === "number" && p - prev === 2) out.push(prev + 1);
    else if (typeof prev === "number" && p - prev > 2) out.push("…");
    out.push(p);
  }
  return out;
}

// ponytail self-check (not auto-run). Verify with:
//   npx tsx -e "import('./src/features/audit-log/components/page-numbers').then(m => m.demo())"
export function demo() {
  const cases: [number, number, string][] = [
    [1, 1, "1"],
    [1, 0, "1"],
    [1, 5, "1,2,…,5"],
    [3, 5, "1,2,3,4,5"],
    [6, 46, "1,…,5,6,7,…,46"],
    [46, 46, "1,…,45,46"],
    [99, 10, "1,…,9,10"], // past the end is clamped
    [3, 4, "1,2,3,4"], // a one-page gap shows the page, not "…"
  ];
  for (const [current, total, expected] of cases) {
    const actual = pageNumbers(current, total).join(",");
    console.assert(actual === expected, `pageNumbers(${current}, ${total}) = ${actual}, expected ${expected}`);
  }
  // eslint-disable-next-line no-console -- self-check demo output
  console.log("page-numbers demo OK");
}
