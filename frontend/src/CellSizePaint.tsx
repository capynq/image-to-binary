import type { CSSProperties } from 'react'
import { CELL_PAINT_SQUARES } from './sliderPaints.constants'

/** The Cell size track as a checkerboard that grows coarser from left to right. */
export function CellSizePaint() {
  return (
    <span className="cell-paint">
      {CELL_PAINT_SQUARES.map((square) => (
        <span
          key={square}
          className="cell-paint-step"
          style={{ '--square': `${square}px` } as CSSProperties}
        />
      ))}
    </span>
  )
}
