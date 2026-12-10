import {
  BYTES_PER_KB,
  CHANGE_SAME_RATIO,
  FACTOR_DECIMALS_BELOW,
  NUMBER_LOCALE,
  SHARE_DECIMALS_BELOW,
  SIZE_SAME_PERCENT,
} from './compare.constants'

export type SizeChange =
  | { readonly kind: 'smaller' | 'larger'; readonly percent: number }
  | { readonly kind: 'same' }

export type ChangeComparison =
  | { readonly kind: 'calmer' | 'busier'; readonly factor: number }
  | { readonly kind: 'same' }
  | { readonly kind: 'still' }

const whole = new Intl.NumberFormat(NUMBER_LOCALE, { maximumFractionDigits: 0 })
const oneDecimal = new Intl.NumberFormat(NUMBER_LOCALE, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

function measurable(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

/** Relative file size; null when the baseline size is unusable. */
export function compareSize(beforeBytes: number, afterBytes: number): SizeChange | null {
  if (!measurable(beforeBytes) || !measurable(afterBytes) || beforeBytes === 0) return null
  const percent = Math.round(Math.abs(1 - afterBytes / beforeBytes) * 100)
  if (percent < SIZE_SAME_PERCENT) return { kind: 'same' }
  return { kind: afterBytes < beforeBytes ? 'smaller' : 'larger', percent }
}

/**
 * How many times fewer pixels change per frame. A variant where nothing changes is `still`;
 * a variant that changes while the baseline never did has no finite factor and yields null.
 */
export function compareChange(beforeShare: number, afterShare: number): ChangeComparison | null {
  if (!measurable(beforeShare) || !measurable(afterShare)) return null
  if (beforeShare === 0 && afterShare === 0) return { kind: 'same' }
  if (afterShare === 0) return { kind: 'still' }
  if (beforeShare === 0) return null
  const ratio = beforeShare / afterShare
  if (ratio >= CHANGE_SAME_RATIO) return { kind: 'calmer', factor: ratio }
  if (1 / ratio >= CHANGE_SAME_RATIO) return { kind: 'busier', factor: 1 / ratio }
  return { kind: 'same' }
}

export function formatKilobytes(bytes: number): string {
  return whole.format(Math.max(0, bytes) / BYTES_PER_KB)
}

/** A 0..1 share as a percentage number without the sign: one decimal below 10 %. */
export function formatShare(share: number): string {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0))
  const percent = clamped * 100
  return clamped > 0 && clamped < SHARE_DECIMALS_BELOW
    ? oneDecimal.format(percent)
    : whole.format(percent)
}

export function formatFactor(factor: number): string {
  return factor < FACTOR_DECIMALS_BELOW ? oneDecimal.format(factor) : whole.format(factor)
}
