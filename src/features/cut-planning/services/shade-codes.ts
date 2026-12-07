// Pure (no DB/server imports) so the Cut Planning page and the server's
// generateBundles split shades identically.

export const SHADE_DELIMITER = "-";

/**
 * "A1-B1-C1" → ["A1", "B1", "C1"]; blanks dropped; empty → ["UNSHADED"].
 * Repeats are kept: "B1-B1" → ["B1", "B1"] means two separate B1 splits.
 */
export function splitShadeCodes(value: unknown): string[] {
  const shades = String(value ?? "")
    .toUpperCase()
    .split(SHADE_DELIMITER)
    .map((shade) => shade.trim())
    .filter(Boolean);
  return shades.length ? shades : ["UNSHADED"];
}

export type ShadeSlot = {
  /** Unique per slot ("B1", "B1#2") — use for form state/React keys. */
  key: string;
  shade: string;
  /** 1 for the first time a shade appears, 2 for its repeat, ... */
  occurrence: number;
};

/**
 * Shade split slots for one Cut. A Cut has one Cut Planning row per inseam,
 * normally all carrying the same shade text, so rows aren't summed: each
 * shade gets as many slots as its highest repeat count in any single row.
 * ["B1-B1", "B1-B1"] → B1, B1#2; ["A1-B1", "B1-B1"] → A1, B1, B1#2.
 */
export function cutShadeSlots(shadeValues: unknown[]): ShadeSlot[] {
  const maxCounts = new Map<string, number>();
  for (const value of shadeValues) {
    const counts = new Map<string, number>();
    for (const shade of splitShadeCodes(value)) counts.set(shade, (counts.get(shade) ?? 0) + 1);
    for (const [shade, count] of counts) maxCounts.set(shade, Math.max(maxCounts.get(shade) ?? 0, count));
  }
  return [...maxCounts].flatMap(([shade, count]) =>
    Array.from({ length: count }, (_, index) => ({
      key: index === 0 ? shade : `${shade}#${index + 1}`,
      shade,
      occurrence: index + 1,
    })),
  );
}

/** Default Cut No. for a split: "12" + B1 → "12B1", its repeat → "12B1-2". */
export function defaultSplitCutNo(cutNo: string, slot: ShadeSlot): string {
  return slot.occurrence === 1 ? `${cutNo}${slot.shade}` : `${cutNo}${slot.shade}-${slot.occurrence}`;
}
