import { CLASSIC_FIT_CELL_SIZE } from './glyphCrop.constants'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from './processing/bounds'

/**
 * The smallest font size whose Classic binary glyphs lose pixels in a tile of `cellSize`, or
 * `null` when every font size fits. Cropping never shrinks as the font grows, so every larger font
 * size crops too. A font size missing from the table counts as cropping.
 */
export function classicCropStart(cellSize: number): number | null {
  for (let fontSize = MIN_FONT_SIZE; fontSize <= MAX_FONT_SIZE; fontSize += 1) {
    const fit = CLASSIC_FIT_CELL_SIZE[fontSize]
    if (fit === undefined || fit === null || cellSize < fit) return fontSize
  }
  return null
}

/**
 * Where the crop zone of `cropStart` begins along the Font size thumb's travel: half a step before
 * the first cropping font size, so the thumb sits wholly outside the zone on the last size that
 * fits and wholly inside it from `cropStart` on. It is below 0 when even the smallest size crops.
 */
export function cropZoneFrom(cropStart: number): number {
  return (cropStart - 0.5 - MIN_FONT_SIZE) / (MAX_FONT_SIZE - MIN_FONT_SIZE)
}
