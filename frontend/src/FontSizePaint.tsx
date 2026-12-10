import type { CSSProperties } from 'react'
import { cropZoneFrom } from './glyphCrop'
import {
  FONT_PAINT_GLYPH_COUNT,
  FONT_PAINT_GLYPHS,
  FONT_PAINT_LARGEST,
  FONT_PAINT_SMALLEST,
} from './sliderPaints.constants'

export interface FontSizePaintProps {
  /** First font size whose glyphs Classic binary crops to the cell, or `null` for no zone. */
  readonly cropStart: number | null
}

const GLYPHS = Array.from({ length: FONT_PAINT_GLYPH_COUNT }, (_, index) => ({
  text: FONT_PAINT_GLYPHS[index % FONT_PAINT_GLYPHS.length],
  size:
    FONT_PAINT_SMALLEST +
    ((FONT_PAINT_LARGEST - FONT_PAINT_SMALLEST) * index) / (FONT_PAINT_GLYPH_COUNT - 1),
}))

/**
 * The Font size track as glyphs growing from left to right, with a hatched zone from the first
 * font size the engine crops to the end of the track when `cropStart` is given.
 */
export function FontSizePaint({ cropStart }: FontSizePaintProps) {
  return (
    <span className="font-paint">
      <span className="font-paint-glyphs">
        {GLYPHS.map((glyph, index) => (
          <span key={index} style={{ fontSize: `${glyph.size}px` }}>
            {glyph.text}
          </span>
        ))}
      </span>
      {cropStart !== null && (
        <span
          className="font-paint-crop"
          data-crop-start={cropStart}
          style={{ '--crop-from': cropZoneFrom(cropStart) } as CSSProperties}
        />
      )}
    </span>
  )
}
