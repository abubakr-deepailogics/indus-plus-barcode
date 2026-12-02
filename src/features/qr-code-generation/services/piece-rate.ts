// Pure (no DB/server imports): shared by the Coupon Generation page, which
// hides zero-rate operations, and the coupons route, which rejects them.

/**
 * True when an operation has a payable Piece Rate. Blank, non-numeric and
 * 0 rates (incl. "0.00") all count as no rate: such operations get no coupons.
 */
export function hasPieceRate(rate: unknown): boolean {
  if (rate === null || rate === undefined) return false;
  const text = String(rate).trim();
  if (!text) return false;
  const value = Number(text);
  return Number.isFinite(value) && value !== 0;
}
