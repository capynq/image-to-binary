import { BYTES_PER_PIXEL } from './compare.constants'

/**
 * How many leading frames of a track stay decoded within `budgetBytes`. Frames past that count
 * are decoded again whenever they are shown, so memory stays bounded for long or large GIFs.
 */
export function cacheableFrames(
  width: number,
  height: number,
  frames: number,
  budgetBytes: number,
): number {
  if (![width, height, frames, budgetBytes].every((value) => Number.isFinite(value))) return 0
  const frameBytes =
    Math.max(1, Math.trunc(width)) * Math.max(1, Math.trunc(height)) * BYTES_PER_PIXEL
  const fitting = Math.floor(Math.max(0, budgetBytes) / frameBytes)
  return Math.min(Math.max(0, Math.trunc(frames)), fitting)
}
